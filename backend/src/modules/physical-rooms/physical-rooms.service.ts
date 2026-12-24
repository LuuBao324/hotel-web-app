import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import {
    addCalendarDays,
    getPropertyDate,
    getStayDates,
    toCalendarDate,
} from '../../shared/utils/stay-dates.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import {
    activeBookingNights,
    inventoryNightKey,
    inventoryTime,
    maintenanceByNight,
} from '../bookings/booking-inventory.js';
import type {
    PhysicalRoomHousekeeping,
    PhysicalRoomInput,
    PhysicalRoomUpdate,
    PhysicalRoomQuery,
    RoomMaintenanceInput,
    RoomCleaningTaskInput,
} from './physical-rooms.schemas.js';
import { activeMaintenance } from './room-maintenance.js';

const fields = {
    id: true,
    number: true,
    floor: true,
    roomTypeId: true,
    isActive: true,
    version: true,
    housekeepingStatus: true,
    updatedAt: true,
    cleaningTasks: {
        where: { completedAt: null },
        select: { id: true, claimedById: true, source: true },
    },
    roomType: { select: { id: true, name: true } },
} satisfies Prisma.PhysicalRoomSelect;

const maintenanceFields = {
    id: true,
    startDate: true,
    endDate: true,
    reason: true,
} satisfies Prisma.RoomMaintenanceBlockSelect;

function maintenanceView(
    block: Prisma.RoomMaintenanceBlockGetPayload<{ select: typeof maintenanceFields }>,
) {
    return {
        ...block,
        startDate: block.startDate.toISOString().slice(0, 10),
        endDate: block.endDate.toISOString().slice(0, 10),
    };
}

function missing(): never {
    throw new HttpError(404, 'PHYSICAL_ROOM_NOT_FOUND', 'The physical room could not be found.');
}
function translate(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new HttpError(
            409,
            'ROOM_NUMBER_CONFLICT',
            'This room number is already in use, including inactive rooms.',
        );
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new HttpError(422, 'ROOM_TYPE_NOT_FOUND', 'Choose an existing room type.');
    }
    throw error;
}
async function authorize(tx: Prisma.TransactionClient, staffId: string, adminOnly = true) {
    await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR SHARE`;
    const staff = await tx.staffUser.findUnique({
        where: { id: staffId },
        select: { role: true, isActive: true },
    });
    assertStaffPermissions(staff, adminOnly ? ['ADMIN'] : ['ADMIN', 'RECEPTIONIST']);
    return staff;
}
async function requireType(tx: Prisma.TransactionClient, id: number) {
    if (!(await tx.roomType.findUnique({ where: { id }, select: { id: true } }))) {
        throw new HttpError(422, 'ROOM_TYPE_NOT_FOUND', 'Choose an existing room type.');
    }
}

async function lockPhysicalRoom(tx: Prisma.TransactionClient, id: number) {
    const [room] = await tx.$queryRaw<{ active: boolean; roomTypeId: number }[]>`
        SELECT is_active AS active, room_type_id AS "roomTypeId"
        FROM physical_rooms WHERE id = ${id} FOR UPDATE`;
    return room ?? missing();
}

async function lockMaintenanceNights(
    tx: Prisma.TransactionClient,
    roomTypeId: number,
    startDate: Date,
    endDate: Date,
) {
    await tx.$queryRaw`
        SELECT stay_date FROM room_inventory_days
        WHERE room_type_id = ${roomTypeId} AND stay_date >= ${startDate}::date AND stay_date < ${endDate}::date
        ORDER BY stay_date FOR UPDATE`;
}

async function assertMaintenanceCapacity(
    tx: Prisma.TransactionClient,
    roomTypeId: number,
    startDate: Date,
    endDate: Date,
) {
    const where = { roomTypeId, stayDate: { gte: startDate, lt: endDate } };
    const allocations = await tx.bookingNight.groupBy({
        by: ['stayDate'],
        where: { ...where, ...activeBookingNights(await inventoryTime(tx)) },
        _count: { _all: true },
    });
    if (!allocations.length) return;
    const booked = new Map(
        allocations.map((night) => [night.stayDate.getTime(), night._count._all]),
    );
    const inventory = await tx.roomInventoryDay.findMany({ where, orderBy: { stayDate: 'asc' } });
    const maintenance = await maintenanceByNight(tx, startDate, endDate, [roomTypeId]);
    const conflict = inventory.find((night) => {
        const used = booked.get(night.stayDate.getTime()) ?? 0;
        return (
            used > 0 &&
            used + 1 + (maintenance.get(inventoryNightKey(night)) ?? 0) >
                night.allotment - night.blocked
        );
    });
    if (conflict)
        throw new HttpError(
            409,
            'MAINTENANCE_INVENTORY_CONFLICT',
            'Existing bookings or payment holds need the available rooms on ' +
                conflict.stayDate.toISOString().slice(0, 10) +
                '.',
        );
}

const conflictBooking = { reference: true, checkIn: true, checkOut: true } as const;

export function createPhysicalRoomsService(database: PrismaClient) {
    return {
        async list(query: PhysicalRoomQuery) {
            const rows = await database.physicalRoom.findMany({
                where: {
                    ...(query.cursor ? { id: { lt: query.cursor } } : {}),
                    ...(query.roomTypeId ? { roomTypeId: query.roomTypeId } : {}),
                    ...(query.state === 'CLEANING'
                        ? { cleaningTasks: { some: { completedAt: null } } }
                        : query.state === 'ALL'
                          ? {}
                          : { isActive: query.state === 'ACTIVE' }),
                },
                select: fields,
                orderBy: { id: 'desc' },
                take: query.limit + 1,
            });
            const data = rows.slice(0, query.limit);
            return {
                data,
                pagination: {
                    nextCursor: rows.length > query.limit ? data[data.length - 1].id : null,
                },
            };
        },
        async timeline(query: { start?: string; cursor?: number }) {
            const start = query.start ?? getPropertyDate();
            const end = addCalendarDays(start, 7);
            const limit = 30;
            const rows = await database.physicalRoom.findMany({
                where: query.cursor ? { id: { lt: query.cursor } } : {},
                orderBy: { id: 'desc' },
                take: limit + 1,
                select: {
                    id: true,
                    number: true,
                    floor: true,
                    isActive: true,
                    roomType: { select: { name: true } },
                    maintenanceBlocks: {
                        where: activeMaintenance(toCalendarDate(start), toCalendarDate(end)),
                        orderBy: { startDate: 'asc' },
                        select: maintenanceFields,
                    },
                    roomNights: {
                        where: {
                            stayDate: { gte: toCalendarDate(start), lt: toCalendarDate(end) },
                            releasedAt: null,
                        },
                        orderBy: { stayDate: 'asc' },
                        select: {
                            stayDate: true,
                            bookingNight: {
                                select: {
                                    booking: {
                                        select: { reference: true, checkIn: true, checkOut: true },
                                    },
                                },
                            },
                        },
                    },
                },
            });
            const data = rows.slice(0, limit).map(({ roomNights, maintenanceBlocks, ...room }) => ({
                ...room,
                maintenance: maintenanceBlocks.map(maintenanceView),
                assignments: roomNights.map(({ stayDate, bookingNight: { booking } }) => ({
                    date: stayDate.toISOString().slice(0, 10),
                    reference: booking.reference,
                    checkIn: booking.checkIn.toISOString().slice(0, 10),
                    checkOut: booking.checkOut.toISOString().slice(0, 10),
                })),
            }));
            return {
                dates: getStayDates(start, end),
                data,
                pagination: { nextCursor: rows.length > limit ? data[limit - 1].id : null },
            };
        },
        async detail(id: number) {
            return (
                (await database.physicalRoom.findUnique({ where: { id }, select: fields })) ??
                missing()
            );
        },
        async create(input: PhysicalRoomInput, staffId: string) {
            try {
                return await database.$transaction(async (tx) => {
                    await authorize(tx, staffId);
                    await requireType(tx, input.roomTypeId);
                    return tx.physicalRoom.create({ data: input, select: fields });
                });
            } catch (error) {
                translate(error);
            }
        },
        async scheduleMaintenance(id: number, input: RoomMaintenanceInput, staffId: string) {
            return database.$transaction(async (tx) => {
                await authorize(tx, staffId, false);
                const current = await tx.physicalRoom.findUnique({
                    where: { id },
                    select: { roomTypeId: true },
                });
                if (!current) missing();
                const { roomTypeId } = current;
                // Use the same lock order as assignment and checkout: type, physical room, inventory nights.
                await tx.$queryRaw`SELECT id FROM room_types WHERE id = ${roomTypeId} FOR SHARE`;
                const room = await lockPhysicalRoom(tx, id);
                if (room.roomTypeId !== roomTypeId)
                    throw new HttpError(
                        409,
                        'PHYSICAL_ROOM_CHANGED',
                        'The room type changed. Refresh the timeline.',
                    );
                if (!room.active)
                    throw new HttpError(
                        409,
                        'ROOM_INACTIVE',
                        'Only active rooms can be scheduled.',
                    );
                const startDate = toCalendarDate(input.startDate);
                const endDate = toCalendarDate(input.endDate);
                await lockMaintenanceNights(tx, roomTypeId, startDate, endDate);
                const [clock] = await tx.$queryRaw<{ today: string }[]>`
                    SELECT (clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS today`;
                if (input.startDate < clock.today)
                    throw new HttpError(
                        422,
                        'MAINTENANCE_START_PASSED',
                        'Choose today or a future start date.',
                    );

                const existing = await tx.roomMaintenanceBlock.findFirst({
                    where: { physicalRoomId: id, ...activeMaintenance(startDate, endDate) },
                    select: { id: true },
                });
                if (existing)
                    throw new HttpError(
                        409,
                        'MAINTENANCE_OVERLAP',
                        'This room already has maintenance during those dates.',
                    );

                let conflict = await tx.bookingRoomNight
                    .findFirst({
                        where: {
                            physicalRoomId: id,
                            releasedAt: null,
                            stayDate: { gte: startDate, lt: endDate },
                        },
                        orderBy: { stayDate: 'asc' },
                        select: {
                            roomPosition: true,
                            bookingNight: { select: { booking: { select: conflictBooking } } },
                        },
                    })
                    .then(
                        (night) =>
                            night && {
                                position: night.roomPosition,
                                booking: night.bookingNight.booking,
                            },
                    );

                if (!conflict && input.startDate === clock.today) {
                    const occupied = await tx.bookingRoom.findFirst({
                        where: { assignedRoomId: id, status: 'CHECKED_IN' },
                        select: { position: true, booking: { select: conflictBooking } },
                    });
                    conflict = occupied;
                }
                if (conflict) {
                    const { booking, position } = conflict;
                    throw new HttpError(
                        409,
                        'MAINTENANCE_BOOKING_CONFLICT',
                        'Move or unassign the reserved room before scheduling maintenance.',
                        {
                            reference: [booking.reference],
                            checkIn: [booking.checkIn.toISOString().slice(0, 10)],
                            checkOut: [booking.checkOut.toISOString().slice(0, 10)],
                            roomPosition: [String(position)],
                        },
                    );
                }

                await assertMaintenanceCapacity(tx, roomTypeId, startDate, endDate);
                return maintenanceView(
                    await tx.roomMaintenanceBlock.create({
                        data: {
                            physicalRoomId: id,
                            roomTypeId,
                            startDate,
                            endDate,
                            reason: input.reason,
                            createdById: staffId,
                        },
                        select: maintenanceFields,
                    }),
                );
            });
        },
        async cancelMaintenance(id: number, blockId: string, staffId: string) {
            return database.$transaction(async (tx) => {
                await authorize(tx, staffId, false);
                const block = await tx.roomMaintenanceBlock.findFirst({
                    where: { id: blockId, physicalRoomId: id },
                    select: { roomTypeId: true, startDate: true, endDate: true },
                });
                if (!block)
                    throw new HttpError(
                        404,
                        'MAINTENANCE_NOT_FOUND',
                        'The maintenance block could not be found.',
                    );
                await tx.$queryRaw`SELECT id FROM room_types WHERE id = ${block.roomTypeId} FOR SHARE`;
                await lockPhysicalRoom(tx, id);
                await lockMaintenanceNights(tx, block.roomTypeId, block.startDate, block.endDate);
                await tx.roomMaintenanceBlock.updateMany({
                    where: { id: blockId, cancelledAt: null },
                    data: { cancelledAt: await inventoryTime(tx), cancelledById: staffId },
                });
                return { id: blockId };
            });
        },
        async applyCleaningTask(
            id: number,
            taskId: string,
            input: RoomCleaningTaskInput,
            staffId: string,
        ) {
            return database.$transaction(async (tx) => {
                const actor = await authorize(tx, staffId, false);
                const room = await lockPhysicalRoom(tx, id);
                const task = await tx.roomCleaningTask.findFirst({
                    where: { id: taskId, physicalRoomId: id },
                });
                if (!task)
                    throw new HttpError(
                        404,
                        'CLEANING_TASK_NOT_FOUND',
                        'The cleaning task could not be found.',
                    );
                const readRoom = () =>
                    tx.physicalRoom.findUniqueOrThrow({ where: { id }, select: fields });
                if (task.completedAt) {
                    if (input.action === 'COMPLETE' && task.completedById === staffId)
                        return readRoom();
                    throw new HttpError(
                        409,
                        'CLEANING_TASK_CLOSED',
                        'This task has already been completed.',
                    );
                }
                if (!room.active)
                    throw new HttpError(409, 'ROOM_INACTIVE', 'Only active rooms can be cleaned.');
                if (input.action === 'CLAIM') {
                    if (task.claimedById === staffId) return readRoom();
                    if (task.claimedById)
                        throw new HttpError(
                            409,
                            'CLEANING_TASK_CLAIMED',
                            'Another staff member has claimed this task.',
                        );
                    await tx.roomCleaningTask.update({
                        where: { id: taskId },
                        data: { claimedAt: await inventoryTime(tx), claimedById: staffId },
                    });
                } else {
                    if (!task.claimedById)
                        throw new HttpError(
                            409,
                            'CLEANING_TASK_UNCLAIMED',
                            'Claim the task before completing it.',
                        );
                    if (task.claimedById !== staffId && actor.role !== 'ADMIN')
                        throw new HttpError(
                            409,
                            'CLEANING_TASK_ASSIGNEE_REQUIRED',
                            'Only the assigned staff member or an administrator can complete this task.',
                        );
                    await tx.roomCleaningTask.update({
                        where: { id: taskId },
                        data: { completedAt: await inventoryTime(tx), completedById: staffId },
                    });
                }
                return tx.physicalRoom.update({
                    where: { id },
                    data: {
                        housekeepingStatus: input.action === 'CLAIM' ? 'CLEANING' : 'READY',
                        version: { increment: 1 },
                    },
                    select: fields,
                });
            });
        },
        async updateHousekeeping(id: number, input: PhysicalRoomHousekeeping, staffId: string) {
            return database.$transaction(async (tx) => {
                await authorize(tx, staffId, false);
                await lockPhysicalRoom(tx, id);
                if (
                    await tx.roomCleaningTask.findFirst({
                        where: { physicalRoomId: id, completedAt: null },
                        select: { id: true },
                    })
                )
                    throw new HttpError(
                        409,
                        'CLEANING_TASK_OPEN',
                        'Finish the open cleaning task to update this room.',
                    );
                const changed = await tx.physicalRoom.updateMany({
                    where: { id, isActive: true, version: input.expectedVersion },
                    data: {
                        housekeepingStatus: input.status,
                        version: { increment: 1 },
                    },
                });
                if (!changed.count) {
                    const room = await tx.physicalRoom.findUnique({
                        where: { id },
                        select: { isActive: true },
                    });
                    if (!room) missing();
                    if (!room.isActive)
                        throw new HttpError(
                            409,
                            'ROOM_INACTIVE',
                            'Only active rooms can change housekeeping status.',
                        );
                    throw new HttpError(
                        409,
                        'PHYSICAL_ROOM_CHANGED',
                        'This room changed. Refresh the directory before saving.',
                    );
                }
                return tx.physicalRoom.findUniqueOrThrow({ where: { id }, select: fields });
            });
        },
        async update(id: number, input: PhysicalRoomUpdate, staffId: string) {
            try {
                return await database.$transaction(
                    async (tx) => {
                        await authorize(tx, staffId);
                        await tx.$queryRaw`SELECT id FROM physical_rooms WHERE id = ${id} FOR UPDATE`;
                        const current = await tx.physicalRoom.findUnique({ where: { id } });
                        if (!current) missing();
                        if (
                            (!input.isActive || input.roomTypeId !== current.roomTypeId) &&
                            (await tx.bookingRoom.findFirst({
                                where: {
                                    assignedRoomId: id,
                                    status: { in: ['CONFIRMED', 'CHECKED_IN'] },
                                },
                                select: { id: true },
                            }))
                        ) {
                            throw new HttpError(
                                409,
                                'ROOM_IN_USE',
                                'Move or remove active booking assignments before inactivating or changing this room type.',
                            );
                        }
                        if (
                            input.roomTypeId !== current.roomTypeId &&
                            (await tx.roomMaintenanceBlock.findFirst({
                                where: {
                                    physicalRoomId: id,
                                    cancelledAt: null,
                                    endDate: {
                                        gt: toCalendarDate(
                                            getPropertyDate(await inventoryTime(tx)),
                                        ),
                                    },
                                },
                                select: { id: true },
                            }))
                        )
                            throw new HttpError(
                                409,
                                'ROOM_HAS_MAINTENANCE',
                                'Cancel upcoming or current maintenance before changing this room type.',
                            );
                        if (
                            !input.isActive &&
                            (await tx.roomCleaningTask.findFirst({
                                where: { physicalRoomId: id, completedAt: null },
                                select: { id: true },
                            }))
                        )
                            throw new HttpError(
                                409,
                                'CLEANING_TASK_OPEN',
                                'Complete the cleaning task before inactivating this room.',
                            );
                        await requireType(tx, input.roomTypeId);
                        const { expectedVersion, ...changes } = input;
                        // A conditional update serializes competing saves without silently overwriting one.
                        const updated = await tx.physicalRoom.updateMany({
                            where: { id, version: expectedVersion },
                            data: { ...changes, version: { increment: 1 } },
                        });
                        if (updated.count === 0) {
                            if (
                                !(await tx.physicalRoom.findUnique({
                                    where: { id },
                                    select: { id: true },
                                }))
                            )
                                missing();
                            throw new HttpError(
                                409,
                                'PHYSICAL_ROOM_CHANGED',
                                'Another administrator changed this room. Reload its details before saving.',
                            );
                        }
                        return tx.physicalRoom.findUniqueOrThrow({ where: { id }, select: fields });
                    },
                    { maxWait: 5000, timeout: 10000 },
                );
            } catch (error) {
                translate(error);
            }
        },
    };
}
