import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { getStayDates, toCalendarDate } from '../../shared/utils/stay-dates.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import { operationReceiptSchema, type BookingOperation } from './booking-operations.schemas.js';

function conflict(code: string, message: string): never {
    throw new HttpError(409, code, message);
}
async function clock(tx: Prisma.TransactionClient) {
    const [value] = await tx.$queryRaw<{ now: Date; today: string }[]>`
        SELECT instant AS now, (instant AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS today
        FROM (SELECT clock_timestamp() AS instant) c`;
    if (!value) throw new Error('Database clock unavailable.');
    return value;
}
function remainingDates(checkIn: Date, checkOut: Date, today: string) {
    const start = checkIn.toISOString().slice(0, 10);
    const end = checkOut.toISOString().slice(0, 10);
    const from = start > today ? start : today;
    return from < end ? getStayDates(from, end) : [];
}
async function assertUnoccupied(tx: Prisma.TransactionClient, roomId: number, bookingId: string) {
    if (
        await tx.booking.findFirst({
            where: { assignedRoomId: roomId, status: 'CHECKED_IN', id: { not: bookingId } },
            select: { id: true },
        })
    ) {
        conflict(
            'ROOM_STILL_OCCUPIED',
            'A guest is still checked into this physical room. Check them out or choose another room.',
        );
    }
}

export function createBookingOperationsService(database: PrismaClient) {
    return {
        async roomOptions(id: string, cursor?: number) {
            return database.$transaction(
                async (tx) => {
                    const booking = await tx.booking.findUnique({ where: { id } });
                    if (!booking)
                        throw new HttpError(
                            404,
                            'BOOKING_NOT_FOUND',
                            'The booking does not exist.',
                        );
                    const { today } = await clock(tx);
                    const dates = remainingDates(booking.checkIn, booking.checkOut, today);
                    if (!['CONFIRMED', 'CHECKED_IN'].includes(booking.status) || dates.length === 0)
                        return { data: [], nextCursor: null };
                    const currentStay =
                        booking.status === 'CHECKED_IN' || booking.checkIn <= toCalendarDate(today);
                    const rows = await tx.physicalRoom.findMany({
                        where: {
                            isActive: true,
                            roomTypeId: booking.roomTypeId,
                            ...(cursor ? { id: { gt: cursor } } : {}),
                            roomNights: {
                                none: {
                                    releasedAt: null,
                                    bookingId: { not: id },
                                    stayDate: {
                                        gte: toCalendarDate(dates[0]),
                                        lt: booking.checkOut,
                                    },
                                },
                            },
                            ...(currentStay
                                ? {
                                      assignedBookings: {
                                          none: { status: 'CHECKED_IN', id: { not: id } },
                                      },
                                  }
                                : {}),
                        },
                        select: { id: true, number: true, floor: true },
                        orderBy: { id: 'asc' },
                        take: 31,
                    });
                    const data = rows.slice(0, 30);
                    return { data, nextCursor: rows.length > 30 ? data[data.length - 1].id : null };
                },
                { isolationLevel: 'RepeatableRead' },
            );
        },
        async apply(id: string, input: BookingOperation, staffId: string) {
            const digest = createHash('sha256')
                .update(
                    JSON.stringify([
                        id,
                        staffId,
                        input.action,
                        input.expectedVersion,
                        input.physicalRoomId ?? null,
                        input.reason,
                    ]),
                )
                .digest('hex');
            try {
                return await database.$transaction(
                    async (tx) => {
                        await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
                        await tx.$executeRaw`SET LOCAL statement_timeout = '8s'`;
                        await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR SHARE`;
                        const staff = await tx.staffUser.findUnique({
                            where: { id: staffId },
                            select: { isActive: true, role: true },
                        });
                        assertStaffPermissions(staff, ['ADMIN', 'RECEPTIONIST']);
                        const locator = await tx.booking.findUnique({
                            where: { id },
                            select: { roomTypeId: true },
                        });
                        if (!locator)
                            throw new HttpError(
                                404,
                                'BOOKING_NOT_FOUND',
                                'The booking does not exist.',
                            );
                        // Shared with creation/cancellation: parent type, booking, physical rooms in ID order, inventory by night.
                        await tx.$queryRaw`SELECT id FROM room_types WHERE id = ${locator.roomTypeId} FOR SHARE`;
                        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
                        const replay = await tx.bookingEvent.findUnique({
                            where: { operationId: input.operationId },
                        });
                        if (replay) {
                            if (
                                replay.requestDigest !== digest ||
                                replay.bookingId !== id ||
                                replay.staffUserId !== staffId
                            )
                                conflict(
                                    'IDEMPOTENCY_CONFLICT',
                                    'This operation key was used for another request.',
                                );
                            return operationReceiptSchema.parse(replay.result);
                        }
                        const booking = await tx.booking.findUniqueOrThrow({ where: { id } });
                        if (booking.version !== input.expectedVersion)
                            conflict(
                                'BOOKING_CHANGED',
                                'This booking changed. Reload its latest details before acting.',
                            );
                        if (!['CONFIRMED', 'CHECKED_IN'].includes(booking.status))
                            conflict(
                                'INVALID_BOOKING_STATE',
                                'This action is not allowed for the current booking state.',
                            );
                        const roomIds = [
                            ...new Set(
                                [booking.assignedRoomId, input.physicalRoomId].filter(
                                    (value): value is number =>
                                        value !== null && value !== undefined,
                                ),
                            ),
                        ].sort((a, b) => a - b);
                        for (const roomId of roomIds)
                            await tx.$queryRaw`SELECT id FROM physical_rooms WHERE id = ${roomId} FOR UPDATE`;
                        const time = await clock(tx);
                        const dates = remainingDates(booking.checkIn, booking.checkOut, time.today);
                        const action = input.action;
                        let newStatus = booking.status;
                        let assignedRoomId = booking.assignedRoomId;
                        let roomDescription = '';
                        const timestamps: {
                            checkedInAt?: Date;
                            checkedOutAt?: Date;
                            noShowAt?: Date;
                        } = {};
                        if (
                            (action === 'ASSIGN_ROOM' || action === 'CHECK_IN') &&
                            dates.length > 0
                        ) {
                            const count = await tx.bookingNight.count({
                                where: {
                                    bookingId: id,
                                    releasedAt: null,
                                    stayDate: {
                                        gte: toCalendarDate(dates[0]),
                                        lt: booking.checkOut,
                                    },
                                },
                            });
                            if (count !== dates.length)
                                conflict(
                                    'BOOKING_ALLOCATION_CONFLICT',
                                    'Nightly capacity allocation is incomplete. No changes were made.',
                                );
                        }
                        if (action === 'ASSIGN_ROOM' || action === 'UNASSIGN_ROOM') {
                            if (dates.length === 0)
                                conflict(
                                    'STAY_DATE_INVALID',
                                    'There are no remaining hotel nights for room assignment.',
                                );
                            if (action === 'UNASSIGN_ROOM' && booking.status !== 'CONFIRMED')
                                conflict(
                                    'INVALID_BOOKING_STATE',
                                    'Move an in-house guest to another room instead of removing their room.',
                                );
                            if (action === 'ASSIGN_ROOM') {
                                const room = await tx.physicalRoom.findUnique({
                                    where: { id: input.physicalRoomId },
                                });
                                if (
                                    !room ||
                                    !room.isActive ||
                                    room.roomTypeId !== booking.roomTypeId
                                )
                                    conflict(
                                        'ROOM_NOT_ELIGIBLE',
                                        'Choose an active physical room of the booked room type.',
                                    );
                                if (
                                    booking.status === 'CHECKED_IN' ||
                                    booking.checkIn <= toCalendarDate(time.today)
                                )
                                    await assertUnoccupied(tx, room.id, id);
                                const occupied = await tx.bookingRoomNight.findFirst({
                                    where: {
                                        physicalRoomId: room.id,
                                        bookingId: { not: id },
                                        releasedAt: null,
                                        stayDate: {
                                            gte: toCalendarDate(dates[0]),
                                            lt: booking.checkOut,
                                        },
                                    },
                                    select: { id: true },
                                });
                                if (occupied)
                                    conflict(
                                        'ROOM_ASSIGNMENT_CONFLICT',
                                        'This physical room is already allocated for part of the stay.',
                                    );
                                assignedRoomId = room.id;
                                roomDescription = `Room ${room.number}. `;
                            } else assignedRoomId = null;
                            await tx.bookingRoomNight.updateMany({
                                where: {
                                    bookingId: id,
                                    releasedAt: null,
                                    stayDate: { gte: toCalendarDate(dates[0]) },
                                },
                                data: { releasedAt: time.now },
                            });
                            if (assignedRoomId !== null) {
                                const roomId = assignedRoomId;
                                await tx.bookingRoomNight.createMany({
                                    data: dates.map((date) => ({
                                        bookingId: id,
                                        stayDate: toCalendarDate(date),
                                        physicalRoomId: roomId,
                                        createdAt: time.now,
                                    })),
                                });
                            }
                        } else if (action === 'CHECK_IN') {
                            if (booking.status !== 'CONFIRMED')
                                conflict(
                                    'INVALID_BOOKING_STATE',
                                    'Only a confirmed booking can be checked in.',
                                );
                            if (
                                time.today < booking.checkIn.toISOString().slice(0, 10) ||
                                dates.length === 0
                            )
                                conflict(
                                    'STAY_DATE_INVALID',
                                    'Check-in must be on or after arrival and before the scheduled departure date.',
                                );
                            if (assignedRoomId === null)
                                conflict(
                                    'ROOM_REQUIRED',
                                    'Assign a physical room before check-in.',
                                );
                            const room = await tx.physicalRoom.findUnique({
                                where: { id: assignedRoomId },
                            });
                            if (!room?.isActive || room.roomTypeId !== booking.roomTypeId)
                                conflict(
                                    'ROOM_NOT_ELIGIBLE',
                                    'The assigned room is no longer eligible.',
                                );
                            await assertUnoccupied(tx, assignedRoomId, id);
                            const count = await tx.bookingRoomNight.count({
                                where: {
                                    bookingId: id,
                                    physicalRoomId: assignedRoomId,
                                    releasedAt: null,
                                    stayDate: {
                                        gte: toCalendarDate(dates[0]),
                                        lt: booking.checkOut,
                                    },
                                },
                            });
                            if (count !== dates.length)
                                conflict(
                                    'ROOM_ASSIGNMENT_CONFLICT',
                                    'The physical-room allocation is incomplete. Reassign the room before check-in.',
                                );
                            newStatus = 'CHECKED_IN';
                            timestamps.checkedInAt = new Date(
                                Math.max(time.now.getTime(), booking.createdAt.getTime()),
                            );
                        } else if (action === 'CHECK_OUT') {
                            if (booking.status !== 'CHECKED_IN')
                                conflict(
                                    'INVALID_BOOKING_STATE',
                                    'Only an in-house booking can be checked out.',
                                );
                            // An early departure returns unused capacity, while the accepted charge remains unchanged.
                            await tx.$queryRaw`SELECT stay_date FROM room_inventory_days WHERE room_type_id = ${booking.roomTypeId} AND stay_date >= ${booking.checkIn}::date AND stay_date < ${booking.checkOut}::date ORDER BY room_type_id, stay_date FOR UPDATE`;
                            const departureTime = await clock(tx);
                            newStatus = 'CHECKED_OUT';
                            timestamps.checkedOutAt = new Date(
                                Math.max(
                                    departureTime.now.getTime(),
                                    booking.checkedInAt?.getTime() ?? booking.createdAt.getTime(),
                                ),
                            );
                            await tx.bookingNight.updateMany({
                                where: {
                                    bookingId: id,
                                    releasedAt: null,
                                    stayDate: { gte: toCalendarDate(departureTime.today) },
                                },
                                data: { releasedAt: departureTime.now },
                            });
                            await tx.bookingRoomNight.updateMany({
                                where: { bookingId: id, releasedAt: null },
                                data: { releasedAt: departureTime.now },
                            });
                        } else {
                            if (booking.status !== 'CONFIRMED')
                                conflict(
                                    'INVALID_BOOKING_STATE',
                                    'Only a confirmed booking can be marked no-show.',
                                );
                            if (time.today <= booking.checkIn.toISOString().slice(0, 10))
                                conflict(
                                    'STAY_DATE_INVALID',
                                    'Mark no-show only after the scheduled arrival hotel day has ended.',
                                );
                            await tx.$queryRaw`SELECT stay_date FROM room_inventory_days WHERE room_type_id = ${booking.roomTypeId} AND stay_date >= ${booking.checkIn}::date AND stay_date < ${booking.checkOut}::date ORDER BY room_type_id, stay_date FOR UPDATE`;
                            const expectedDates = getStayDates(
                                booking.checkIn.toISOString().slice(0, 10),
                                booking.checkOut.toISOString().slice(0, 10),
                            );
                            const nights = await tx.bookingNight.findMany({
                                where: {
                                    bookingId: id,
                                    stayDate: { gte: booking.checkIn, lt: booking.checkOut },
                                },
                                orderBy: { stayDate: 'asc' },
                                select: { stayDate: true, releasedAt: true },
                            });
                            if (
                                nights.length !== expectedDates.length ||
                                nights.some(
                                    (night, index) =>
                                        night.releasedAt !== null ||
                                        night.stayDate.toISOString().slice(0, 10) !==
                                            expectedDates[index],
                                )
                            )
                                conflict(
                                    'BOOKING_ALLOCATION_CONFLICT',
                                    'Nightly allocation needs review. No changes were made.',
                                );
                            // Capacity changes share the exact nightly lock protocol used by creation/cancellation.
                            const finalTime = await clock(tx);
                            const released = await tx.bookingNight.updateMany({
                                where: { bookingId: id, releasedAt: null },
                                data: { releasedAt: finalTime.now },
                            });
                            const expected = getStayDates(
                                booking.checkIn.toISOString().slice(0, 10),
                                booking.checkOut.toISOString().slice(0, 10),
                            ).length;
                            if (released.count !== expected)
                                conflict(
                                    'BOOKING_ALLOCATION_CONFLICT',
                                    'Nightly allocation needs review. No changes were made.',
                                );
                            await tx.bookingRoomNight.updateMany({
                                where: { bookingId: id, releasedAt: null },
                                data: { releasedAt: finalTime.now },
                            });
                            newStatus = 'NO_SHOW';
                            timestamps.noShowAt = new Date(
                                Math.max(finalTime.now.getTime(), booking.createdAt.getTime()),
                            );
                        }
                        const saved = await tx.booking.update({
                            where: { id },
                            data: {
                                status: newStatus,
                                assignedRoomId,
                                ...timestamps,
                                version: { increment: 1 },
                            },
                        });
                        const receipt = {
                            bookingId: id,
                            operationId: input.operationId,
                            action,
                            status: saved.status,
                            version: saved.version,
                            assignedRoomId: saved.assignedRoomId,
                        };
                        const eventType =
                            action === 'ASSIGN_ROOM'
                                ? 'ROOM_ASSIGNED'
                                : action === 'UNASSIGN_ROOM'
                                  ? 'ROOM_UNASSIGNED'
                                  : action === 'CHECK_IN'
                                    ? 'CHECKED_IN'
                                    : action === 'CHECK_OUT'
                                      ? 'CHECKED_OUT'
                                      : 'NO_SHOW';
                        await tx.bookingEvent.create({
                            data: {
                                bookingId: id,
                                staffUserId: staffId,
                                eventType,
                                previousStatus: booking.status,
                                newStatus: saved.status,
                                reason: `${roomDescription}${input.reason}`,
                                operationId: input.operationId,
                                requestDigest: digest,
                                result: receipt,
                                createdAt:
                                    timestamps.checkedOutAt ??
                                    timestamps.checkedInAt ??
                                    timestamps.noShowAt ??
                                    time.now,
                            },
                        });
                        return receipt;
                    },
                    { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 },
                );
            } catch (error) {
                if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
                    conflict(
                        'ROOM_ASSIGNMENT_CONFLICT',
                        'A room allocation or operation key changed concurrently. Reload the booking before retrying.',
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
