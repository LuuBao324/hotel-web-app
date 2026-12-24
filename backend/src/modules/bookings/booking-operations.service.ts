import { createHash } from 'node:crypto';
import {
    Prisma,
    type PrismaClient,
    type Booking,
    type BookingRoom,
    type PhysicalRoom,
    type RoomCleaningSource,
} from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { getStayDates, toCalendarDate } from '../../shared/utils/stay-dates.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import { activeMaintenance, assertRoomNotBlocked } from '../physical-rooms/room-maintenance.js';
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
async function assertUnoccupied(
    tx: Prisma.TransactionClient,
    roomId: number,
    bookingId: string,
    position = 1,
) {
    if (
        await tx.bookingRoom.findFirst({
            where: {
                assignedRoomId: roomId,
                status: 'CHECKED_IN',
                OR: [{ bookingId: { not: bookingId } }, { position: { not: position } }],
            },
            select: { id: true },
        })
    ) {
        conflict(
            'ROOM_STILL_OCCUPIED',
            'A guest is still checked into this physical room. Check them out or choose another room.',
        );
    }
}

function assertReadyForCheckIn(status: PhysicalRoom['housekeepingStatus']) {
    if (status !== 'READY')
        conflict('ROOM_NOT_READY', 'Set the assigned room to Ready before checking in.');
}

async function queueRoomCleaning(
    tx: Prisma.TransactionClient,
    roomId: number | null,
    bookingRoomId: string,
    source: RoomCleaningSource = 'CHECKOUT',
) {
    if (roomId === null) return;
    await tx.physicalRoom.update({
        where: { id: roomId },
        data: { housekeepingStatus: 'DIRTY', version: { increment: 1 } },
    });
    await tx.roomCleaningTask.create({ data: { physicalRoomId: roomId, bookingRoomId, source } });
}

async function assertReadyForMove(tx: Prisma.TransactionClient, room: PhysicalRoom) {
    if (room.housekeepingStatus !== 'READY')
        conflict('ROOM_MOVE_NOT_READY', 'Choose a Ready room before moving the guest.');
    if (
        await tx.roomCleaningTask.findFirst({
            where: { physicalRoomId: room.id, completedAt: null },
            select: { id: true },
        })
    )
        conflict(
            'ROOM_CLEANING_REQUIRED',
            'Complete the room’s cleaning task before moving an in-house guest there.',
        );
}

async function applyRoomOperation(
    tx: Prisma.TransactionClient,
    booking: Booking,
    unit: BookingRoom,
    input: BookingOperation,
    staffId: string,
    digest: string,
) {
    const { id, checkIn, checkOut } = booking;
    const { position } = unit;
    const action = input.action;
    if (!['CONFIRMED', 'CHECKED_IN'].includes(unit.status) || action === 'NO_SHOW')
        conflict('INVALID_BOOKING_STATE', 'This action is unavailable for the selected room.');
    const physicalIds = [
        ...new Set(
            [unit.assignedRoomId, input.physicalRoomId].filter(
                (value): value is number => value !== null && value !== undefined,
            ),
        ),
    ].sort((a, b) => a - b);
    for (const roomId of physicalIds)
        await tx.$queryRaw`SELECT id FROM physical_rooms WHERE id = ${roomId} FOR UPDATE`;
    const time = await clock(tx);
    const dates = remainingDates(checkIn, checkOut, time.today);
    const now = new Date(
        Math.max(time.now.getTime(), booking.createdAt.getTime(), unit.checkedInAt?.getTime() ?? 0),
    );
    let status = unit.status;
    let assignedRoomId = unit.assignedRoomId;
    const changes: Prisma.BookingRoomUncheckedUpdateInput = {};
    const allocation = { bookingId: id, roomPosition: position, releasedAt: null };
    if (action === 'ASSIGN_ROOM' || action === 'CHECK_IN') {
        if (!dates.length) conflict('STAY_DATE_INVALID', 'There are no remaining nights.');
        if (
            (await tx.bookingNight.count({
                where: { ...allocation, stayDate: { gte: toCalendarDate(dates[0]), lt: checkOut } },
            })) !== dates.length
        )
            conflict('BOOKING_ALLOCATION_CONFLICT', 'Room capacity is incomplete.');
        const roomId = action === 'ASSIGN_ROOM' ? input.physicalRoomId : assignedRoomId;
        if (!roomId) conflict('ROOM_REQUIRED', 'Assign a physical room before check-in.');
        const room = await tx.physicalRoom.findUnique({ where: { id: roomId } });
        if (!room?.isActive || room.roomTypeId !== unit.roomTypeId)
            conflict('ROOM_NOT_ELIGIBLE', 'Choose an active physical room of the booked type.');
        if (
            action === 'CHECK_IN' ||
            unit.status === 'CHECKED_IN' ||
            checkIn <= toCalendarDate(time.today)
        )
            await assertUnoccupied(tx, roomId, id, position);
        await assertRoomNotBlocked(tx, roomId, toCalendarDate(dates[0]), checkOut);
        if (action === 'ASSIGN_ROOM') {
            const movingGuest = unit.status === 'CHECKED_IN' && assignedRoomId !== roomId;
            if (movingGuest) await assertReadyForMove(tx, room);
            const occupied = await tx.bookingRoomNight.findFirst({
                where: {
                    physicalRoomId: roomId,
                    releasedAt: null,
                    stayDate: { gte: toCalendarDate(dates[0]), lt: checkOut },
                    OR: [{ bookingId: { not: id } }, { roomPosition: { not: position } }],
                },
                select: { id: true },
            });
            if (occupied)
                conflict(
                    'ROOM_ASSIGNMENT_CONFLICT',
                    'This room is already allocated for the stay.',
                );
            await tx.bookingRoomNight.updateMany({
                where: { ...allocation, stayDate: { gte: toCalendarDate(dates[0]) } },
                data: { releasedAt: time.now },
            });
            await tx.bookingRoomNight.createMany({
                data: dates.map((date) => ({
                    bookingId: id,
                    roomPosition: position,
                    stayDate: toCalendarDate(date),
                    physicalRoomId: roomId,
                    createdAt: time.now,
                })),
            });
            if (movingGuest) await queueRoomCleaning(tx, assignedRoomId, unit.id, 'ROOM_MOVE');
            assignedRoomId = roomId;
        } else {
            if (status !== 'CONFIRMED')
                conflict('INVALID_BOOKING_STATE', 'This room has already checked in.');
            if (toCalendarDate(time.today) < checkIn)
                conflict('STAY_DATE_INVALID', 'Check-in opens on arrival day.');
            if (
                (await tx.bookingRoomNight.count({
                    where: {
                        ...allocation,
                        physicalRoomId: roomId,
                        stayDate: { gte: toCalendarDate(dates[0]), lt: checkOut },
                    },
                })) !== dates.length
            )
                conflict('ROOM_ASSIGNMENT_CONFLICT', 'Reassign the room before check-in.');
            assertReadyForCheckIn(room.housekeepingStatus);
            status = 'CHECKED_IN';
            changes.checkedInAt = now;
        }
    } else if (action === 'UNASSIGN_ROOM') {
        if (status !== 'CONFIRMED')
            conflict('INVALID_BOOKING_STATE', 'An occupied room must be moved or checked out.');
        await tx.bookingRoomNight.updateMany({ where: allocation, data: { releasedAt: time.now } });
        assignedRoomId = null;
    } else {
        if (status !== 'CHECKED_IN')
            conflict('INVALID_BOOKING_STATE', 'Only an occupied room can check out.');
        await tx.$queryRaw`SELECT stay_date FROM room_inventory_days
            WHERE room_type_id = ${unit.roomTypeId} AND stay_date >= ${checkIn}::date AND stay_date < ${checkOut}::date
            ORDER BY room_type_id, stay_date FOR UPDATE`;
        const departure = await clock(tx);
        await tx.bookingNight.updateMany({
            where: { ...allocation, stayDate: { gte: toCalendarDate(departure.today) } },
            data: { releasedAt: departure.now },
        });
        await tx.bookingRoomNight.updateMany({
            where: allocation,
            data: { releasedAt: departure.now },
        });
        await queueRoomCleaning(tx, assignedRoomId, unit.id);
        status = 'CHECKED_OUT';
        changes.checkedOutAt = new Date(Math.max(now.getTime(), departure.now.getTime()));
    }
    await tx.bookingRoom.update({
        where: { id: unit.id },
        data: { status, assignedRoomId, ...changes },
    });
    const orderChanges: Prisma.BookingUncheckedUpdateInput = { version: { increment: 1 } };
    if (action === 'CHECK_IN' && booking.status === 'CONFIRMED') {
        orderChanges.status = 'CHECKED_IN';
        orderChanges.checkedInAt = now;
        orderChanges.assignedRoomId = assignedRoomId;
    } else if (
        action === 'ASSIGN_ROOM' &&
        unit.status === 'CHECKED_IN' &&
        unit.assignedRoomId !== null &&
        booking.assignedRoomId === unit.assignedRoomId
    ) {
        orderChanges.assignedRoomId = assignedRoomId;
    } else if (
        action === 'CHECK_OUT' &&
        !(await tx.bookingRoom.count({ where: { bookingId: id, status: { not: 'CHECKED_OUT' } } }))
    ) {
        orderChanges.status = 'CHECKED_OUT';
        orderChanges.checkedOutAt = changes.checkedOutAt;
    }
    const saved = await tx.booking.update({ where: { id }, data: orderChanges });
    const receipt = {
        bookingId: id,
        operationId: input.operationId,
        action,
        status,
        version: saved.version,
        roomPosition: position,
        assignedRoomId,
    };
    const activity = {
        ASSIGN_ROOM: 'assigned',
        UNASSIGN_ROOM: 'unassigned',
        CHECK_IN: 'checked in',
        CHECK_OUT: 'checked out',
        NO_SHOW: 'no-show',
    };
    await tx.bookingEvent.create({
        data: {
            bookingId: id,
            staffUserId: staffId,
            eventType: 'BOOKING_ROOM_UPDATED',
            previousStatus: booking.status,
            newStatus: saved.status,
            reason: `Room ${position} ${activity[action]}. ${input.reason}`,
            operationId: input.operationId,
            requestDigest: digest,
            result: receipt,
            createdAt: now,
        },
    });
    return receipt;
}

export function createBookingOperationsService(database: PrismaClient) {
    return {
        async roomOptions(id: string, cursor?: number, position?: number) {
            return database.$transaction(
                async (tx) => {
                    const booking = await tx.booking.findUnique({
                        where: { id },
                        include: { rooms: true },
                    });
                    if (!booking)
                        throw new HttpError(
                            404,
                            'BOOKING_NOT_FOUND',
                            'The booking does not exist.',
                        );
                    const unit = booking.rooms.find((room) => room.position === (position ?? 1));
                    if (!unit || (booking.rooms.length > 1 && position === undefined))
                        return { data: [], nextCursor: null };
                    const { today } = await clock(tx);
                    const dates = remainingDates(booking.checkIn, booking.checkOut, today);
                    if (!['CONFIRMED', 'CHECKED_IN'].includes(unit.status) || dates.length === 0)
                        return { data: [], nextCursor: null };
                    const currentStay =
                        booking.status === 'CHECKED_IN' || booking.checkIn <= toCalendarDate(today);
                    const rows = await tx.physicalRoom.findMany({
                        where: {
                            isActive: true,
                            roomTypeId: unit.roomTypeId,
                            ...(cursor ? { id: { gt: cursor } } : {}),
                            ...(unit.status === 'CHECKED_IN'
                                ? {
                                      id: {
                                          ...(cursor ? { gt: cursor } : {}),
                                          ...(unit.assignedRoomId === null
                                              ? {}
                                              : { not: unit.assignedRoomId }),
                                      },
                                      housekeepingStatus: 'READY',
                                      cleaningTasks: { none: { completedAt: null } },
                                  }
                                : {}),
                            maintenanceBlocks: {
                                none: activeMaintenance(toCalendarDate(dates[0]), booking.checkOut),
                            },
                            roomNights: {
                                none: {
                                    releasedAt: null,
                                    OR: [
                                        { bookingId: { not: id } },
                                        { roomPosition: { not: unit.position } },
                                    ],
                                    stayDate: {
                                        gte: toCalendarDate(dates[0]),
                                        lt: booking.checkOut,
                                    },
                                },
                            },
                            ...(currentStay
                                ? {
                                      assignedBookingRooms: {
                                          none: {
                                              status: 'CHECKED_IN',
                                              OR: [
                                                  { bookingId: { not: id } },
                                                  { position: { not: unit.position } },
                                              ],
                                          },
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
                        ...(input.roomPosition !== undefined ? [input.roomPosition] : []),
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
                            select: { rooms: { select: { roomTypeId: true } } },
                        });
                        if (!locator)
                            throw new HttpError(
                                404,
                                'BOOKING_NOT_FOUND',
                                'The booking does not exist.',
                            );
                        // Shared with creation/cancellation: parent type, booking, physical rooms in ID order, inventory by night.
                        const typeIds = [...new Set(locator.rooms.map((room) => room.roomTypeId))];
                        if (!typeIds.length)
                            conflict(
                                'BOOKING_ALLOCATION_CONFLICT',
                                'This booking has no room units.',
                            );
                        await tx.$queryRaw`SELECT id FROM room_types WHERE id IN (${Prisma.join(typeIds)}) ORDER BY id FOR SHARE`;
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
                        const booking = await tx.booking.findUniqueOrThrow({
                            where: { id },
                            include: { rooms: true },
                        });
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
                        if (booking.rooms.length > 1) {
                            const unit = booking.rooms.find(
                                (room) => room.position === input.roomPosition,
                            );
                            if (!unit)
                                conflict('ROOM_REQUIRED', 'Choose a room within this reservation.');
                            return applyRoomOperation(tx, booking, unit, input, staffId, digest);
                        }
                        if (input.roomPosition !== undefined && input.roomPosition !== 1)
                            conflict('ROOM_REQUIRED', 'Choose a room within this reservation.');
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
                                await assertRoomNotBlocked(
                                    tx,
                                    room.id,
                                    toCalendarDate(dates[0]),
                                    booking.checkOut,
                                );
                                if (booking.status === 'CHECKED_IN' && room.id !== assignedRoomId)
                                    await assertReadyForMove(tx, room);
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
                            if (
                                booking.status === 'CHECKED_IN' &&
                                assignedRoomId !== booking.assignedRoomId
                            )
                                await queueRoomCleaning(
                                    tx,
                                    booking.assignedRoomId,
                                    booking.rooms[0].id,
                                    'ROOM_MOVE',
                                );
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
                            await assertRoomNotBlocked(
                                tx,
                                assignedRoomId,
                                toCalendarDate(dates[0]),
                                booking.checkOut,
                            );
                            assertReadyForCheckIn(room.housekeepingStatus);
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
                            await queueRoomCleaning(tx, assignedRoomId, booking.rooms[0].id);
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
                            ...(input.roomPosition === 1 ? { roomPosition: 1 } : {}),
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
