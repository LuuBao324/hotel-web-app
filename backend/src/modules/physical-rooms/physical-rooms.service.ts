import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import {
    addCalendarDays,
    getPropertyDate,
    getStayDates,
    toCalendarDate,
} from '../../shared/utils/stay-dates.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import type {
    PhysicalRoomHousekeeping,
    PhysicalRoomInput,
    PhysicalRoomUpdate,
    PhysicalRoomQuery,
} from './physical-rooms.schemas.js';

const fields = {
    id: true,
    number: true,
    floor: true,
    roomTypeId: true,
    isActive: true,
    version: true,
    housekeepingStatus: true,
    updatedAt: true,
    roomType: { select: { id: true, name: true } },
} satisfies Prisma.PhysicalRoomSelect;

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
}
async function requireType(tx: Prisma.TransactionClient, id: number) {
    if (!(await tx.roomType.findUnique({ where: { id }, select: { id: true } }))) {
        throw new HttpError(422, 'ROOM_TYPE_NOT_FOUND', 'Choose an existing room type.');
    }
}

export function createPhysicalRoomsService(database: PrismaClient) {
    return {
        async list(query: PhysicalRoomQuery) {
            const rows = await database.physicalRoom.findMany({
                where: {
                    ...(query.cursor ? { id: { lt: query.cursor } } : {}),
                    ...(query.roomTypeId ? { roomTypeId: query.roomTypeId } : {}),
                    ...(query.state === 'ALL' ? {} : { isActive: query.state === 'ACTIVE' }),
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
            const data = rows.slice(0, limit).map(({ roomNights, ...room }) => ({
                ...room,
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
        async updateHousekeeping(id: number, input: PhysicalRoomHousekeeping, staffId: string) {
            return database.$transaction(async (tx) => {
                await authorize(tx, staffId, false);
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
