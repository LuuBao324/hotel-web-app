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
import {
    activeBookingNights,
    inventoryNightKey,
    inventoryTime,
    maintenanceByNight,
} from './booking-inventory.js';
import { vnpayPaymentUrl, type VnpayConfig } from '../payments/vnpay.js';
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

function checkoutAcknowledgement(
    booking: BookingAcknowledgement,
    attempt: { id: string; expiresAt: Date; paymentUrl: string },
) {
    return {
        ...acknowledgement(booking),
        status: 'PENDING_PAYMENT' as const,
        attemptId: attempt.id,
        expiresAt: attempt.expiresAt.toISOString(),
        paymentUrl: attempt.paymentUrl,
    };
}

function normalizeRooms(input: BookingInput) {
    const counts = new Map<number, number>();
    const requested =
        input.rooms ?? (input.roomTypeId ? [{ roomTypeId: input.roomTypeId, quantity: 1 }] : []);
    for (const { roomTypeId, quantity } of requested)
        counts.set(roomTypeId, (counts.get(roomTypeId) ?? 0) + quantity);
    return [...counts]
        .sort(([left], [right]) => left - right)
        .map(([roomTypeId, quantity]) => ({ roomTypeId, quantity }));
}

function digest(input: BookingInput, selection: ReturnType<typeof normalizeRooms>): string {
    const single = selection.length === 1 && selection[0].quantity === 1;
    const roomOccupancy = input.rooms?.some((room) => room.guests !== undefined)
        ? input.rooms
        : undefined;
    return createHash('sha256')
        .update(
            JSON.stringify([
                roomOccupancy ? 3 : single ? 1 : 2,
                roomOccupancy ?? (single ? selection[0].roomTypeId : selection),
                input.checkIn,
                input.checkOut,
                input.guests,
                input.guest.name,
                input.guest.email,
                input.guest.phone,
                input.reviewedTotalVnd,
                input.reviewedPolicyVersion,
                ...(input.children === undefined ? [] : [input.children]),
            ]),
        )
        .digest('hex');
}

function unavailable(): never {
    throw new HttpError(409, 'ROOM_UNAVAILABLE', 'This room is unavailable for the full stay.');
}

// Construct once per process with its shared client and a server-owned policy.
// No default commercial policy is selected by this internal service.
export type StaffBookingSource = 'WALK_IN' | 'PHONE';
type StaffBookingContext = { actorId: string; source: StaffBookingSource };

export function createBookingService(
    database: PrismaClient,
    policy: BookingPolicy,
    notificationChannel: NotificationChannel = 'LOCAL',
    viewLinkSecret?: string,
    provider?: VnpayConfig | null,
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
        selection: ReturnType<typeof normalizeRooms>,
        ownerId: string | undefined,
        ip: string,
        staff?: StaffBookingContext,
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
                    const checkout = await tx.paymentAttempt.findFirst({
                        where: { bookingId: request.booking.id, isCheckout: true },
                    });
                    if (checkout) return checkoutAcknowledgement(request.booking, checkout);
                    const receipt = acknowledgement(request.booking);
                    return original
                        ? {
                              ...receipt,
                              totalVnd: agreementSnapshotSchema.parse(original.snapshot).totalVnd,
                          }
                        : receipt;
                }
                if (claimed !== 1) throw new Error('Incomplete persisted booking request.');

                const typeIds = selection.map(({ roomTypeId }) => roomTypeId);
                await tx.$queryRaw`
                    SELECT id FROM room_types WHERE id IN (${Prisma.join(typeIds)})
                    ORDER BY id FOR SHARE`;
                const types = await tx.roomType.findMany({
                    where: { id: { in: typeIds }, isPublished: true },
                });
                if (types.length !== selection.length) unavailable();
                const typesById = new Map(types.map((type) => [type.id, type]));
                const capacity = selection.reduce(
                    (sum, { roomTypeId, quantity }) =>
                        sum + (typesById.get(roomTypeId)?.maxGuests ?? 0) * quantity,
                    0,
                );
                if (capacity < input.guests) unavailable();

                const arrival = toCalendarDate(input.checkIn);
                const departure = toCalendarDate(input.checkOut);
                const dates = getStayDates(input.checkIn, input.checkOut);
                const range = { gte: arrival, lt: departure };
                await tx.$queryRaw`
                    SELECT room_type_id, stay_date FROM room_inventory_days
                    WHERE room_type_id IN (${Prisma.join(typeIds)}) AND stay_date >= ${arrival}::date
                        AND stay_date < ${departure}::date
                    ORDER BY room_type_id, stay_date FOR UPDATE`;
                await tx.$queryRaw`
                    SELECT room_type_id, stay_date FROM room_daily_rates
                    WHERE room_type_id IN (${Prisma.join(typeIds)}) AND stay_date >= ${arrival}::date
                        AND stay_date < ${departure}::date
                    ORDER BY room_type_id, stay_date FOR UPDATE`;

                const inventory = await tx.roomInventoryDay.findMany({
                    where: { roomTypeId: { in: typeIds }, stayDate: range },
                });
                const rates = await tx.roomDailyRate.findMany({
                    where: { roomTypeId: { in: typeIds }, stayDate: range },
                    orderBy: [{ roomTypeId: 'asc' }, { stayDate: 'asc' }],
                });
                // Read fresh allocations after acquiring the same nightly locks as calendar edits and cancellations.
                const allocationTime = await inventoryTime(tx);
                const allocations = await tx.bookingNight.groupBy({
                    by: ['roomTypeId', 'stayDate'],
                    where: {
                        roomTypeId: { in: typeIds },
                        stayDate: range,
                        ...activeBookingNights(allocationTime),
                    },
                    _count: { _all: true },
                });
                const maintenance = await maintenanceByNight(tx, arrival, departure, typeIds);
                const currentTime = { now: await inventoryTime(tx) };
                if (input.checkIn < getPropertyDate(currentTime.now)) {
                    throw new HttpError(
                        409,
                        'STAY_EXPIRED',
                        'Check-in is now in the past in hotel local time.',
                    );
                }
                const allocated = new Map(
                    allocations.map((day) => [inventoryNightKey(day), day._count._all]),
                );
                const availableUnits = selection.flatMap(({ roomTypeId, quantity }) => {
                    const type = typesById.get(roomTypeId);
                    const stock = inventory.filter((day) => day.roomTypeId === roomTypeId);
                    const nightlyRates = rates.filter((rate) => rate.roomTypeId === roomTypeId);
                    if (
                        !type ||
                        stock.length !== dates.length ||
                        nightlyRates.length !== dates.length ||
                        stock.some(
                            (day) =>
                                day.stopSell ||
                                day.allotment -
                                    day.blocked -
                                    (maintenance.get(inventoryNightKey(day)) ?? 0) -
                                    (allocated.get(inventoryNightKey(day)) ?? 0) <
                                    quantity,
                        )
                    )
                        unavailable();
                    return Array.from({ length: quantity }, () => ({ type, nightlyRates }));
                });
                const occupancy = input.rooms?.some((room) => room.guests !== undefined)
                    ? input.rooms
                    : undefined;
                const units = occupancy
                    ? occupancy.map(({ roomTypeId, guests, children }) => {
                          const unit = availableUnits.find(({ type }) => type.id === roomTypeId);
                          if (!unit || guests === undefined || guests > unit.type.maxGuests)
                              unavailable();
                          return { ...unit, guests, children };
                      })
                    : availableUnits.map((unit) => ({
                          ...unit,
                          guests: availableUnits.length === 1 ? input.guests : null,
                          children: availableUnits.length === 1 ? input.children : undefined,
                      }));
                const [primaryRoom] = units;
                const total = units.reduce(
                    (sum, unit) => sum + calculateRoomSubtotal(unit.nightlyRates),
                    0n,
                );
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

                const online = input.paymentChoice === 'ONLINE_SANDBOX';
                if (online && (total < 1n || total > 9999999999n))
                    throw new HttpError(
                        422,
                        'PAYMENT_AMOUNT_LIMIT',
                        'The total is outside the sandbox provider limit.',
                    );
                const holdExpiresAt = online
                    ? new Date(currentTime.now.getTime() + 15 * 60 * 1000)
                    : null;
                const booking = await tx.booking.create({
                    data: {
                        reference: `H-${randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase()}`,
                        ownerId,
                        paymentChoice: input.paymentChoice,
                        status: online ? 'PENDING_PAYMENT' : 'CONFIRMED',
                        holdExpiresAt,
                        roomTypeId: primaryRoom.type.id,
                        checkIn: arrival,
                        checkOut: departure,
                        guests: input.guests,
                        guestName: input.guest.name,
                        guestEmail: input.guest.email,
                        guestPhone: input.guest.phone,
                        roomNameSnapshot: primaryRoom.type.name,
                        roomSubtotalVnd: total,
                        totalVnd: total,
                        currency: 'VND',
                        policySnapshot,
                        cancellationDeadlineAt: deadline,
                        createdAt: currentTime.now,
                    },
                    select: acknowledgementSelect,
                });
                if (ownerId)
                    await tx.guestAccount.update({
                        where: { id: ownerId },
                        data: { name: input.guest.name, phone: input.guest.phone },
                    });
                if (primaryRoom.guests !== null) {
                    await tx.bookingRoom.update({
                        where: { bookingId_position: { bookingId: booking.id, position: 1 } },
                        data: { guestCount: primaryRoom.guests, childCount: primaryRoom.children },
                    });
                }
                if (units.length > 1) {
                    await tx.bookingRoom.createMany({
                        data: units.slice(1).map((unit, index) => ({
                            bookingId: booking.id,
                            position: index + 2,
                            roomTypeId: unit.type.id,
                            roomNameSnapshot: unit.type.name,
                            guestCount: unit.guests,
                            childCount: unit.children,
                            status: booking.status,
                        })),
                    });
                }
                await tx.bookingNight.createMany({
                    data: units.flatMap((unit, index) =>
                        unit.nightlyRates.map((rate) => ({
                            bookingId: booking.id,
                            roomPosition: index + 1,
                            stayDate: rate.stayDate,
                            roomTypeId: unit.type.id,
                            priceVnd: rate.pricePerNight,
                        })),
                    ),
                });
                await ensureCurrentAgreement(tx, booking.id);
                if (!online)
                    await tx.bookingEvent.create({
                        data: {
                            bookingId: booking.id,
                            eventType: 'CREATED',
                            newStatus: 'CONFIRMED',
                            staffUserId: staff?.actorId,
                            reason: staff
                                ? staff.source === 'WALK_IN'
                                    ? 'Walk-in reservation'
                                    : 'Phone reservation'
                                : undefined,
                            createdAt: currentTime.now,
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
                if (!online)
                    await enqueueBookingNotification(
                        tx,
                        booking.id,
                        'BOOKING_CONFIRMED',
                        notificationChannel,
                    );
                await tx.idempotencyRequest.update({
                    where: { id: request.id },
                    data: { bookingId: booking.id, completedAt: currentTime.now },
                });
                if (holdExpiresAt && provider) {
                    const draft = {
                        id: randomUUID(),
                        amountVnd: total,
                        createdAt: currentTime.now,
                        expiresAt: holdExpiresAt,
                    };
                    const attempt = await tx.paymentAttempt.create({
                        data: {
                            ...draft,
                            bookingId: booking.id,
                            operationId: randomUUID(),
                            requestDigest,
                            merchantCode: provider.merchantCode,
                            paymentUrl: vnpayPaymentUrl(provider, draft, ip),
                            isCheckout: true,
                        },
                    });
                    return checkoutAcknowledgement(booking, attempt);
                }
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
        async createBooking(
            rawInput: unknown,
            rawKey: unknown,
            ownerId?: string,
            ip = '127.0.0.1',
            staff?: StaffBookingContext,
        ) {
            const parsed = bookingInputSchema.safeParse(rawInput);
            const key = idempotencyKeySchema.safeParse(rawKey);
            if (!parsed.success || !key.success) {
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Provide valid booking details and an idempotency key.',
                );
            }
            if (parsed.data.paymentChoice === 'ONLINE_SANDBOX' && !provider)
                throw new HttpError(
                    409,
                    'PAYMENT_UNAVAILABLE',
                    'Online sandbox checkout is unavailable.',
                );
            const selection = normalizeRooms(parsed.data);
            const legacyDigest = digest(parsed.data, selection);
            const requestDigest =
                ownerId || parsed.data.paymentChoice === 'ONLINE_SANDBOX' || staff
                    ? createHash('sha256')
                          .update(
                              JSON.stringify([
                                  ownerId,
                                  parsed.data.paymentChoice ?? 'HOTEL',
                                  legacyDigest,
                                  ...(staff ? [staff.actorId, staff.source] : []),
                              ]),
                          )
                          .digest('hex')
                    : legacyDigest;
            for (let attempt = 0; ; attempt++) {
                try {
                    return await allocate(
                        parsed.data,
                        key.data,
                        requestDigest,
                        selection,
                        ownerId,
                        ip,
                        staff,
                    );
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
