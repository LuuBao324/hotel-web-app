import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient, type Booking } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { getStayDates, toCalendarDate } from '../../shared/utils/stay-dates.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import { agreementSnapshotSchema, ensureCurrentAgreement } from './booking-agreements.js';
import { changeReceiptSchema, type BookingChange } from './booking-changes.schemas.js';
import { activeBookingNights, inventoryNightKey, maintenanceByNight } from './booking-inventory.js';
import { evaluateStayExtension } from './booking-extensions.js';
import { bookingPolicy } from './booking-policy.js';

function conflict(code: string, message: string): never {
    throw new HttpError(409, code, message);
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function evaluate(
    tx: Prisma.TransactionClient,
    booking: Booking,
    dates: { checkIn: string; checkOut: string },
) {
    if ((await tx.bookingRoom.count({ where: { bookingId: booking.id } })) > 1)
        conflict(
            'MULTI_ROOM_ACTION_UNAVAILABLE',
            'Contact the hotel for changes to a multi-room reservation.',
        );
    const [clock] = await tx.$queryRaw<
        { now: Date; today: string }[]
    >`SELECT instant AS now, (instant AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS today FROM (SELECT clock_timestamp() AS instant) c`;
    if (!clock) throw new Error('Database clock unavailable.');
    if (booking.status !== 'CONFIRMED')
        conflict('INVALID_BOOKING_STATE', 'Only a confirmed booking can change stay dates.');
    if (clock.now >= booking.cancellationDeadlineAt)
        conflict('CHANGE_DEADLINE_PASSED', 'The accepted flexible-change deadline has passed.');
    if (dates.checkIn < clock.today)
        conflict('STAY_DATE_INVALID', 'The new arrival cannot be in the past.');
    if (
        dates.checkIn === booking.checkIn.toISOString().slice(0, 10) &&
        dates.checkOut === booking.checkOut.toISOString().slice(0, 10)
    )
        conflict('STAY_UNCHANGED', 'Choose different stay dates.');
    const oldDates = getStayDates(
        booking.checkIn.toISOString().slice(0, 10),
        booking.checkOut.toISOString().slice(0, 10),
    );
    const oldNights = await tx.bookingNight.findMany({
        where: { bookingId: booking.id, releasedAt: null },
        orderBy: { stayDate: 'asc' },
    });
    if (
        oldNights.length !== oldDates.length ||
        oldNights.some(
            (night, index) => night.stayDate.toISOString().slice(0, 10) !== oldDates[index],
        )
    )
        conflict(
            'BOOKING_ALLOCATION_CONFLICT',
            'The current nightly allocation needs review. No changes were made.',
        );
    const type = await tx.roomType.findUniqueOrThrow({ where: { id: booking.roomTypeId } });
    if (!type.isPublished || type.maxGuests < booking.guests)
        conflict('ROOM_UNAVAILABLE', 'This room type is not eligible for the changed stay.');
    const range = { gte: toCalendarDate(dates.checkIn), lt: toCalendarDate(dates.checkOut) };
    const days = getStayDates(dates.checkIn, dates.checkOut);
    const inventory = await tx.roomInventoryDay.findMany({
        where: { roomTypeId: type.id, stayDate: range },
        orderBy: { stayDate: 'asc' },
    });
    const rates = await tx.roomDailyRate.findMany({
        where: { roomTypeId: type.id, stayDate: range },
        orderBy: { stayDate: 'asc' },
    });
    const used = await tx.bookingNight.groupBy({
        by: ['stayDate'],
        where: {
            roomTypeId: type.id,
            stayDate: range,
            ...activeBookingNights(clock.now),
            bookingId: { not: booking.id },
        },
        _count: { _all: true },
    });
    const maintenance = await maintenanceByNight(tx, range.gte, range.lt, [type.id]);
    const counts = new Map(
        used.map((row) => [row.stayDate.toISOString().slice(0, 10), row._count._all]),
    );
    if (
        inventory.length !== days.length ||
        rates.length !== days.length ||
        inventory.some(
            (day, index) =>
                day.stayDate.toISOString().slice(0, 10) !== days[index] ||
                day.stopSell ||
                day.allotment -
                    day.blocked -
                    (maintenance.get(inventoryNightKey(day)) ?? 0) -
                    (counts.get(days[index]) ?? 0) <
                    1,
        )
    )
        conflict('ROOM_UNAVAILABLE', 'The changed stay is unavailable for at least one night.');
    const snapshot = agreementSnapshotSchema.parse({
        roomTypeId: type.id,
        ...dates,
        guests: booking.guests,
        roomName: type.name,
        nightlyRates: rates.map((rate) => ({
            date: rate.stayDate.toISOString().slice(0, 10),
            priceVnd: String(rate.pricePerNight),
        })),
        totalVnd: rates.reduce((sum, rate) => sum + BigInt(rate.pricePerNight), 0n).toString(),
        currency: 'VND',
        policy: { version: bookingPolicy.version, terms: bookingPolicy.terms },
        cancellationDeadlineAt: bookingPolicy.getCancellationDeadline(dates.checkIn).toISOString(),
    });
    return {
        bookingId: booking.id,
        expectedVersion: booking.version,
        snapshot,
        quoteDigest: hash([booking.id, booking.version, snapshot]),
        evaluatedAt: clock.now.toISOString(),
    };
}

async function review(
    tx: Prisma.TransactionClient,
    booking: Booking,
    dates: { checkIn: string; checkOut: string },
) {
    if (booking.status !== 'CHECKED_IN')
        return { quote: await evaluate(tx, booking, dates), extension: null };
    const extension = await evaluateStayExtension(tx, booking, dates);
    return {
        extension,
        quote: {
            bookingId: booking.id,
            expectedVersion: booking.version,
            snapshot: extension.snapshot,
            quoteDigest: hash([booking.id, booking.version, extension.snapshot]),
            evaluatedAt: extension.evaluatedAt,
        },
    };
}

export function createBookingChangesService(database: PrismaClient) {
    return {
        quote(id: string, dates: { checkIn: string; checkOut: string }) {
            return database.$transaction(
                async (tx) => {
                    const booking = await tx.booking.findUnique({ where: { id } });
                    if (!booking)
                        throw new HttpError(
                            404,
                            'BOOKING_NOT_FOUND',
                            'The booking does not exist.',
                        );
                    return (await review(tx, booking, dates)).quote;
                },
                { isolationLevel: 'RepeatableRead' },
            );
        },
        async apply(id: string, input: BookingChange, staffId: string) {
            const digest = hash([
                'CHANGE_STAY',
                id,
                staffId,
                input.operationId,
                input.expectedVersion,
                input.checkIn,
                input.checkOut,
                input.reviewedQuoteDigest,
                input.guestConfirmed,
                input.reason,
            ]);
            try {
                return await database.$transaction(
                    async (tx) => {
                        await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
                        await tx.$executeRaw`SET LOCAL statement_timeout = '8s'`;
                        await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR SHARE`;
                        assertStaffPermissions(
                            await tx.staffUser.findUnique({
                                where: { id: staffId },
                                select: { isActive: true, role: true },
                            }),
                            ['ADMIN', 'RECEPTIONIST'],
                        );
                        const locator = await tx.booking.findUnique({
                            where: { id },
                            select: { roomTypeId: true, rooms: { select: { roomTypeId: true } } },
                        });
                        if (!locator)
                            throw new HttpError(
                                404,
                                'BOOKING_NOT_FOUND',
                                'The booking does not exist.',
                            );
                        const typeIds = [
                            ...new Set([
                                locator.roomTypeId,
                                ...locator.rooms.map((unit) => unit.roomTypeId),
                            ]),
                        ];
                        await tx.$queryRaw`SELECT id FROM room_types WHERE id IN (${Prisma.join(typeIds)}) ORDER BY id FOR SHARE`;
                        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
                        const replay = await tx.bookingEvent.findUnique({
                            where: { operationId: input.operationId },
                        });
                        if (replay) {
                            if (
                                replay.requestDigest !== digest ||
                                replay.staffUserId !== staffId ||
                                replay.bookingId !== id
                            )
                                conflict(
                                    'IDEMPOTENCY_CONFLICT',
                                    'This operation key was used for another request.',
                                );
                            return changeReceiptSchema.parse(replay.result);
                        }
                        const booking = await tx.booking.findUniqueOrThrow({ where: { id } });
                        if (booking.version !== input.expectedVersion)
                            conflict(
                                'BOOKING_CHANGED',
                                'Reload the booking and request a new quote.',
                            );
                        const extending = booking.status === 'CHECKED_IN';
                        const unitRooms = extending
                            ? await tx.bookingRoom.findMany({
                                  where: { bookingId: id },
                                  select: { assignedRoomId: true },
                              })
                            : [booking];
                        const roomIds = unitRooms.flatMap((unit) =>
                            unit.assignedRoomId === null ? [] : [unit.assignedRoomId],
                        );
                        if (roomIds.length)
                            await tx.$queryRaw`SELECT id FROM physical_rooms WHERE id IN (${Prisma.join(roomIds)}) ORDER BY id FOR UPDATE`;
                        const dates = [
                            ...new Set([
                                ...getStayDates(
                                    booking.checkIn.toISOString().slice(0, 10),
                                    booking.checkOut.toISOString().slice(0, 10),
                                ),
                                ...getStayDates(input.checkIn, input.checkOut),
                            ]),
                        ].sort();
                        const inventoryDates = extending
                            ? getStayDates(input.checkIn, input.checkOut).filter(
                                  (date) => date >= booking.checkOut.toISOString().slice(0, 10),
                              )
                            : dates;
                        if (inventoryDates.length)
                            await tx.$queryRaw`SELECT stay_date FROM room_inventory_days WHERE room_type_id IN (${Prisma.join(typeIds)}) AND stay_date IN (${Prisma.join(inventoryDates.map((date) => Prisma.sql`${toCalendarDate(date)}::date`))}) ORDER BY room_type_id, stay_date FOR UPDATE`;
                        const { quote, extension } = await review(tx, booking, input);
                        if (quote.quoteDigest !== input.reviewedQuoteDigest)
                            conflict(
                                'QUOTE_CHANGED',
                                'Rates or policy changed. Review a new quote before saving.',
                            );
                        const previous = await ensureCurrentAgreement(tx, id);
                        // Bind legacy notification intent to the old agreement before changing any accepted fields.
                        await tx.outboxEvent.updateMany({
                            where: { bookingId: id, agreementId: null },
                            data: { agreementId: previous.id },
                        });
                        const now = new Date(quote.evaluatedAt);
                        if (extension) {
                            for (const { physicalRoomId, ...night } of extension.extraNights) {
                                const { stayDate, roomPosition, priceVnd } = night;
                                await tx.bookingNight.upsert({
                                    where: {
                                        bookingId_stayDate_roomPosition: {
                                            bookingId: id,
                                            stayDate,
                                            roomPosition,
                                        },
                                    },
                                    create: { bookingId: id, ...night },
                                    update: { priceVnd, releasedAt: null },
                                });
                                await tx.bookingRoomNight.create({
                                    data: { bookingId: id, stayDate, roomPosition, physicalRoomId },
                                });
                            }
                        } else {
                            await tx.bookingRoomNight.updateMany({
                                where: { bookingId: id, releasedAt: null },
                                data: { releasedAt: now },
                            });
                            await tx.bookingNight.updateMany({
                                where: { bookingId: id, releasedAt: null },
                                data: { releasedAt: now },
                            });
                            for (const night of quote.snapshot.nightlyRates) {
                                const stayDate = toCalendarDate(night.date);
                                await tx.bookingNight.upsert({
                                    where: {
                                        bookingId_stayDate_roomPosition: {
                                            bookingId: id,
                                            stayDate,
                                            roomPosition: 1,
                                        },
                                    },
                                    create: {
                                        bookingId: id,
                                        roomTypeId: booking.roomTypeId,
                                        stayDate,
                                        priceVnd: Number(night.priceVnd),
                                    },
                                    update: { priceVnd: Number(night.priceVnd), releasedAt: null },
                                });
                            }
                        }
                        const saved = await tx.booking.update({
                            where: { id },
                            data: {
                                checkIn: toCalendarDate(input.checkIn),
                                checkOut: toCalendarDate(input.checkOut),
                                roomNameSnapshot: quote.snapshot.roomName,
                                roomSubtotalVnd: BigInt(quote.snapshot.totalVnd),
                                totalVnd: BigInt(quote.snapshot.totalVnd),
                                policySnapshot: quote.snapshot.policy,
                                cancellationDeadlineAt: new Date(
                                    quote.snapshot.cancellationDeadlineAt,
                                ),
                                ...(extension ? {} : { assignedRoomId: null }),
                                version: { increment: 1 },
                            },
                        });
                        const agreement = await tx.bookingAgreement.create({
                            data: {
                                bookingId: id,
                                version: saved.version,
                                snapshot: quote.snapshot,
                                staffUserId: staffId,
                                reason: input.reason,
                                createdAt: now,
                            },
                        });
                        const receipt = {
                            bookingId: id,
                            operationId: input.operationId,
                            action: 'CHANGE_STAY' as const,
                            version: saved.version,
                            agreementId: agreement.id,
                        };
                        await tx.bookingEvent.create({
                            data: {
                                bookingId: id,
                                staffUserId: staffId,
                                eventType: 'STAY_CHANGED',
                                previousStatus: booking.status,
                                newStatus: booking.status,
                                reason: input.reason,
                                operationId: input.operationId,
                                requestDigest: digest,
                                result: receipt,
                                createdAt: now,
                            },
                        });
                        return receipt;
                    },
                    { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 },
                );
            } catch (error) {
                if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
                    conflict(
                        'IDEMPOTENCY_CONFLICT',
                        'This operation key was used concurrently. Reload the booking.',
                    );
                if (
                    error instanceof Prisma.PrismaClientKnownRequestError &&
                    error.code === 'P2010' &&
                    error.meta?.code === '55P03'
                )
                    throw new HttpError(
                        503,
                        'BOOKING_BUSY',
                        'This booking is busy. Reload before trying again.',
                    );
                throw error;
            }
        },
    };
}
