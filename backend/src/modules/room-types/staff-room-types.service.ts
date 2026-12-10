import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { getPropertyDate, toCalendarDate } from '../../shared/utils/stay-dates.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import type {
    StaffRoomInput,
    StaffRoomUpdate,
    StaffRoomPublication,
} from './staff-room-types.schemas.js';

const fields = {
    id: true,
    slug: true,
    name: true,
    description: true,
    pricePerNight: true,
    maxGuests: true,
    isPublished: true,
    version: true,
    updatedAt: true,
} satisfies Prisma.RoomTypeSelect;

function translateConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new HttpError(
            409,
            'SLUG_CONFLICT',
            'This slug is already in use. Choose a different slug or refresh the catalogue.',
        );
    }
    throw error;
}

async function authorizeWriter(tx: Prisma.TransactionClient, staffId: string): Promise<void> {
    // Recheck under a staff lock so a role/status update cannot race an authorized write.
    await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR SHARE`;
    const staff = await tx.staffUser.findUnique({
        where: { id: staffId },
        select: { isActive: true, role: true },
    });
    assertStaffPermissions(staff, ['ADMIN']);
}

export function createStaffRoomTypesService(database: PrismaClient) {
    return {
        async list(cursor: number | undefined, limit: number) {
            const rows = await database.roomType.findMany({
                where: cursor ? { id: { lt: cursor } } : {},
                orderBy: { id: 'desc' },
                take: limit + 1,
                select: fields,
            });
            const more = rows.length > limit;
            const data = rows.slice(0, limit);
            return { data, pagination: { nextCursor: more ? data[data.length - 1].id : null } };
        },
        async detail(id: number) {
            const room = await database.roomType.findUnique({ where: { id }, select: fields });
            if (!room)
                throw new HttpError(
                    404,
                    'ROOM_NOT_FOUND',
                    'The requested room type does not exist.',
                );
            return room;
        },
        async create(input: StaffRoomInput, staffId: string) {
            try {
                return await database.$transaction(async (tx) => {
                    await authorizeWriter(tx, staffId);
                    return tx.roomType.create({
                        data: { ...input, isPublished: false },
                        select: fields,
                    });
                });
            } catch (error) {
                translateConflict(error);
            }
        },
        async update(id: number, input: StaffRoomUpdate | StaffRoomPublication, staffId: string) {
            try {
                return await database.$transaction(
                    async (tx) => {
                        await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
                        await authorizeWriter(tx, staffId);
                        // Booking creation takes a shared room-type lock before nightly locks.
                        await tx.$queryRaw`SELECT id FROM room_types WHERE id = ${id} FOR UPDATE`;
                        const current = await tx.roomType.findUnique({ where: { id } });
                        if (!current)
                            throw new HttpError(
                                404,
                                'ROOM_NOT_FOUND',
                                'The requested room type does not exist.',
                            );
                        if (current.version !== input.expectedVersion) {
                            throw new HttpError(
                                409,
                                'ROOM_TYPE_CHANGED',
                                'Another administrator changed this room type. Reload its latest details before saving.',
                            );
                        }
                        if ('maxGuests' in input && input.maxGuests < current.maxGuests) {
                            const clock = await tx.$queryRaw<
                                { now: Date }[]
                            >`SELECT clock_timestamp() AS now`;
                            const today = toCalendarDate(getPropertyDate(clock[0].now));
                            const incompatible = await tx.booking.findFirst({
                                where: {
                                    roomTypeId: id,
                                    status: { in: ['CONFIRMED', 'CHECKED_IN'] },
                                    checkOut: { gt: today },
                                    guests: { gt: input.maxGuests },
                                },
                                select: { id: true },
                            });
                            if (incompatible)
                                throw new HttpError(
                                    409,
                                    'CAPACITY_IN_USE',
                                    'An active or upcoming confirmed booking requires a higher guest capacity.',
                                );
                        }
                        const { expectedVersion: _version, ...changes } = input;
                        return tx.roomType.update({
                            where: { id },
                            data: { ...changes, version: { increment: 1 } },
                            select: fields,
                        });
                    },
                    { maxWait: 5000, timeout: 10000 },
                );
            } catch (error) {
                translateConflict(error);
            }
        },
    };
}
