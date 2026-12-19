import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import { HttpError } from '../../shared/errors/http-error.js';
import type { HotelServiceChange, HotelServiceDraft } from './hotel-services.schemas.js';

const pageSize = 24;
const publicFields = {
    id: true,
    name: true,
    description: true,
    priceVnd: true,
    advanceNoticeDays: true,
    unit: true,
} as const;
const staffFields = {
    ...publicFields,
    dailyCapacity: true,
    department: true,
    version: true,
    isPublished: true,
} as const;

async function authorizeWriter(tx: Prisma.TransactionClient, staffId: string) {
    await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR SHARE`;
    const staff = await tx.staffUser.findUnique({
        where: { id: staffId },
        select: { isActive: true, role: true },
    });
    assertStaffPermissions(staff, ['ADMIN']);
}

export function createHotelServicesService(database: PrismaClient) {
    async function list(cursor?: number, publishedOnly = false) {
        const rows = await database.hotelService.findMany({
            where: {
                ...(publishedOnly ? { isPublished: true } : {}),
                ...(cursor ? { id: { lt: cursor } } : {}),
            },
            select: staffFields,
            take: pageSize + 1,
            orderBy: { id: 'desc' },
        });
        const data = rows.slice(0, pageSize);
        const nextCursor = rows.length > pageSize ? data[data.length - 1].id : null;
        return { data, pagination: { nextCursor } };
    }
    return {
        async listPublic(cursor?: number) {
            const page = await list(cursor, true);
            return {
                data: page.data.map(
                    ({ id, name, description, priceVnd, unit, advanceNoticeDays }) => ({
                        id,
                        name,
                        description,
                        priceVnd,
                        advanceNoticeDays,
                        unit,
                    }),
                ),
                pagination: page.pagination,
            };
        },
        listStaff: list,
        create(input: HotelServiceDraft, staffId: string) {
            return database.$transaction(async (tx) => {
                await authorizeWriter(tx, staffId);
                return tx.hotelService.create({ data: input, select: staffFields });
            });
        },
        update(id: number, input: HotelServiceChange, staffId: string) {
            const { expectedVersion, ...changes } = input;
            return database.$transaction(async (tx) => {
                await authorizeWriter(tx, staffId);
                const result = await tx.hotelService.updateMany({
                    where: { id, version: expectedVersion },
                    data: { ...changes, version: { increment: 1 } },
                });
                if (!result.count) {
                    const exists = await tx.hotelService.findUnique({
                        where: { id },
                        select: { id: true },
                    });
                    if (!exists)
                        throw new HttpError(
                            404,
                            'HOTEL_SERVICE_NOT_FOUND',
                            'This service could not be found.',
                        );
                    throw new HttpError(
                        409,
                        'HOTEL_SERVICE_CHANGED',
                        'The service changed. Reload the catalogue before saving.',
                    );
                }
                return tx.hotelService.findUniqueOrThrow({ where: { id }, select: staffFields });
            });
        },
    };
}
