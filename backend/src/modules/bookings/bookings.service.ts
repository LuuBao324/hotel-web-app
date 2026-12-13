import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
    Prisma,
    type PrismaClient,
    type NotificationChannel,
} from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { getPropertyDate, getStayDates, toCalendarDate } from '../../shared/utils/stay-dates.js';
import { bookingInputSchema, idempotencyKeySchema, type BookingInput } from './bookings.schemas.js';
import { bookingViewToken, hashBookingCredential } from './booking-view-token.js';
import { calculateRoomSubtotal } from './booking-pricing.js';
import { enqueueBookingNotification } from '../notifications/enqueue-notification.js';
import { agreementSnapshotSchema, ensureCurrentAgreement } from './booking-agreements.js';

export type BookingPolicy = {
    version: string;
    terms: string;
    getCancellationDeadline: (checkIn: string) => Date;
};

const acknowledgementSelect = {
    id: true,
    reference: true,
    status: true,
    totalVnd: true,
    currency: true,
} satisfies Prisma.BookingSelect;

type BookingAcknowledgement = Prisma.BookingGetPayload<{ select: typeof acknowledgementSelect }>;

function acknowledgement(booking: BookingAcknowledgement) {
    return {
        bookingId: booking.id,
        reference: booking.reference,
        // An idempotent replay acknowledges the original creation, not a later stay transition.
        status: 'CONFIRMED' as const,
        totalVnd: booking.totalVnd.toString(),
        currency: booking.currency,
    };
}

function digest(input: BookingInput): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                1,
                input.roomTypeId,
                input.checkIn,
                input.checkOut,
                input.guests,
                input.guest.name,
                input.guest.email,
                input.guest.phone,
                input.reviewedTotalVnd,
                input.reviewedPolicyVersion,
            ]),
        )
        .digest('hex');
}

function unavailable(): never {
    throw new HttpError(409, 'ROOM_UNAVAILABLE', 'This room is unavailable for the full stay.');
}

// Construct once per process with its shared client and a server-owned policy.
// No default commercial policy is selected by this internal service.
export function createBookingService(
    database: PrismaClient,
    policy: BookingPolicy,
    notificationChannel: NotificationChannel = 'LOCAL',
    viewLinkSecret?: string,
) {
    const policySnapshot = z
        .object({
            version: z.string().trim().min(1).max(100),
            terms: z.string().trim().min(1).max(5000),
        })
        .parse({ version: policy.version, terms: policy.terms });

    async function allocate(
        input: BookingInput,
        key: string,
        requestDigest: string,
        ownerId?: string,
    ) {
        return database.$transaction(
            async (tx) => {
                await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
                await tx.$executeRaw`SET LOCAL statement_timeout = '8s'`;

                const claimed = await tx.$executeRaw`
                INSERT INTO idempotency_requests (id, operation, idempotency_key, request_digest)
                VALUES (${randomUUID()}::uuid, 'CREATE_BOOKING', ${key}, ${requestDigest})
                ON CONFLICT (operation, idempotency_key) DO NOTHING`;
                // A conflicting insert waits for its owner. This separate statement sees its commit.
                const request = await tx.idempotencyRequest.findUniqueOrThrow({
                    where: {
                        operation_idempotencyKey: {
                            operation: 'CREATE_BOOKING',
                            idempotencyKey: key,
                        },
                    },
                    include: { booking: { select: acknowledgementSelect } },
                });
                if (request.requestDigest !== requestDigest) {
                    throw new HttpError(
                        409,
                        'IDEMPOTENCY_CONFLICT',
                        'This key was used for a different request.',
                    );
                }
                if (request.booking) {
                    const original = await tx.bookingAgreement.findFirst({
                        where: { bookingId: request.booking.id },
                        orderBy: { version: 'asc' },
                    });
                    const receipt = acknowledgement(request.booking);
                    return original
                        ? {
                              ...receipt,
                              totalVnd: agreementSnapshotSchema.parse(original.snapshot).totalVnd,
                          }
                        : receipt;
                }
                if (claimed !== 1) throw new Error('Incomplete persisted booking request.');

                await tx.$queryRaw`
                SELECT id FROM room_types WHERE id = ${input.roomTypeId} FOR SHARE`;
                const room = await tx.roomType.findUnique({ where: { id: input.roomTypeId } });
                if (!room || !room.isPublished || room.maxGuests < input.guests) unavailable();

                const arrival = toCalendarDate(input.checkIn);
                const departure = toCalendarDate(input.checkOut);
                const dates = getStayDates(input.checkIn, input.checkOut);
                // All future cancellation/admin writers must take these same ordered locks.
                await tx.$queryRaw`
                SELECT room_type_id, stay_date FROM room_inventory_days
                WHERE room_type_id = ${room.id} AND stay_date >= ${arrival}::date
                    AND stay_date < ${departure}::date
                ORDER BY room_type_id, stay_date FOR UPDATE`;
                await tx.$queryRaw`
                SELECT room_type_id, stay_date FROM room_daily_rates
                WHERE room_type_id = ${room.id} AND stay_date >= ${arrival}::date
                    AND stay_date < ${departure}::date
                ORDER BY room_type_id, stay_date FOR UPDATE`;

                const range = { gte: arrival, lt: departure };
                const inventory = await tx.roomInventoryDay.findMany({
                    where: { roomTypeId: room.id, stayDate: range },
                    orderBy: { stayDate: 'asc' },
                });
                const rates = await tx.roomDailyRate.findMany({
                    where: { roomTypeId: room.id, stayDate: range },
                    orderBy: { stayDate: 'asc' },
                });
                // Count AFTER the lock statements, with a fresh READ COMMITTED snapshot.
                const allocations = await tx.bookingNight.groupBy({
                    by: ['stayDate'],
                    where: { roomTypeId: room.id, stayDate: range, releasedAt: null },
                    _count: { _all: true },
                });
                const currentTime = await tx.$queryRaw<
                    [{ now: Date }]
                >`SELECT clock_timestamp() AS now`;
                if (input.checkIn < getPropertyDate(currentTime[0].now)) {
                    throw new HttpError(
                        409,
                        'STAY_EXPIRED',
                        'Check-in is now in the past in hotel local time.',
                    );
                }
                const allocated = new Map(
                    allocations.map((day) => [day.stayDate.getTime(), day._count._all]),
                );
                if (inventory.length !== dates.length || rates.length !== dates.length)
                    unavailable();
                for (const day of inventory) {
                    if (
                        day.stopSell ||
                        day.allotment - day.blocked - (allocated.get(day.stayDate.getTime()) ?? 0) <
                            1
                    ) {
                        unavailable();
                    }
                }
                const total = calculateRoomSubtotal(rates);
                if (input.reviewedPolicyVersion !== policySnapshot.version) {
                    throw new HttpError(
                        409,
                        'POLICY_CHANGED',
                        'Review the current cancellation policy.',
                    );
                }
                if (total !== BigInt(input.reviewedTotalVnd)) {
                    throw new HttpError(409, 'PRICE_CHANGED', 'Review the current stay price.');
                }
                const deadline = policy.getCancellationDeadline(input.checkIn);
                if (!Number.isFinite(deadline.getTime()))
                    throw new Error('Invalid server policy deadline.');

                const booking = await tx.booking.create({
                    data: {
                        reference: `H-${randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase()}`,
                        ownerId,
                        paymentChoice: input.paymentChoice,
                        roomTypeId: room.id,
                        checkIn: arrival,
                        checkOut: departure,
                        guests: input.guests,
                        guestName: input.guest.name,
                        guestEmail: input.guest.email,
                        guestPhone: input.guest.phone,
                        roomNameSnapshot: room.name,
                        roomSubtotalVnd: total,
                        totalVnd: total,
                        currency: 'VND',
                        policySnapshot,
                        cancellationDeadlineAt: deadline,
                        createdAt: currentTime[0].now,
                    },
                    select: acknowledgementSelect,
                });
                if (ownerId)
                    await tx.guestAccount.update({
                        where: { id: ownerId },
                        data: { name: input.guest.name, phone: input.guest.phone },
                    });
                await tx.bookingNight.createMany({
                    data: rates.map((rate) => ({
                        bookingId: booking.id,
                        stayDate: rate.stayDate,
                        roomTypeId: room.id,
                        priceVnd: rate.pricePerNight,
                    })),
                });
                await ensureCurrentAgreement(tx, booking.id);
                await tx.bookingEvent.create({
                    data: {
                        bookingId: booking.id,
                        eventType: 'CREATED',
                        newStatus: 'CONFIRMED',
                        createdAt: currentTime[0].now,
                    },
                });
                if (viewLinkSecret)
                    await tx.bookingViewLink.create({
                        data: {
                            bookingId: booking.id,
                            tokenHash: hashBookingCredential(
                                bookingViewToken(viewLinkSecret, booking.id),
                            ),
                        },
                    });
                await enqueueBookingNotification(
                    tx,
                    booking.id,
                    'BOOKING_CONFIRMED',
                    notificationChannel,
                );
                await tx.idempotencyRequest.update({
                    where: { id: request.id },
                    data: { bookingId: booking.id, completedAt: currentTime[0].now },
                });
                return acknowledgement(booking);
            },
            { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 },
        );
    }

    return {
        getPolicy(rawCheckIn: unknown) {
            const checkIn = z.iso.date().safeParse(rawCheckIn);
            if (!checkIn.success) {
                throw new HttpError(422, 'VALIDATION_ERROR', 'Provide a valid check-in date.');
            }
            return {
                ...policySnapshot,
                cancellationDeadlineAt: policy.getCancellationDeadline(checkIn.data).toISOString(),
            };
        },
        async createBooking(rawInput: unknown, rawKey: unknown, ownerId?: string) {
            const parsed = bookingInputSchema.safeParse(rawInput);
            const key = idempotencyKeySchema.safeParse(rawKey);
            if (!parsed.success || !key.success) {
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Provide valid booking details and an idempotency key.',
                );
            }
            const legacyDigest = digest(parsed.data);
            const requestDigest = ownerId
                ? createHash('sha256')
                      .update(
                          JSON.stringify([
                              ownerId,
                              parsed.data.paymentChoice ?? 'HOTEL',
                              legacyDigest,
                          ]),
                      )
                      .digest('hex')
                : legacyDigest;
            for (let attempt = 0; ; attempt++) {
                try {
                    return await allocate(parsed.data, key.data, requestDigest, ownerId);
                } catch (error) {
                    if (
                        attempt < 2 &&
                        error instanceof Prisma.PrismaClientKnownRequestError &&
                        (error.code === 'P2034' ||
                            (error.code === 'P2010' &&
                                (error.meta?.code === '40P01' || error.meta?.code === '40001')))
                    )
                        continue;
                    throw error;
                }
            }
        },
    };
}
