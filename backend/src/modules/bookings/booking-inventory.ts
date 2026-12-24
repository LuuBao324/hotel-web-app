import { Prisma } from '../../generated/prisma/client.js';

export function inventoryNightKey({
    roomTypeId,
    stayDate,
}: {
    roomTypeId: number;
    stayDate: Date;
}) {
    return roomTypeId + ':' + stayDate.getTime();
}

export async function maintenanceByNight(
    tx: Prisma.TransactionClient,
    start: Date,
    end: Date,
    roomTypeIds: number[],
) {
    if (!roomTypeIds.length) return new Map<string, number>();
    const rows = await tx.$queryRaw<{ roomTypeId: number; stayDate: Date; blocked: number }[]>`
        SELECT room_type_id AS "roomTypeId", stay_date AS "stayDate",
            room_maintenance_count(room_type_id, stay_date) AS blocked
        FROM room_inventory_days
        WHERE stay_date >= ${start}::date AND stay_date < ${end}::date
            AND room_type_id IN (${Prisma.join(roomTypeIds)})
    `;
    return new Map(rows.map((row) => [inventoryNightKey(row), row.blocked]));
}

export async function inventoryTime(tx: Prisma.TransactionClient): Promise<Date> {
    const [clock] = await tx.$queryRaw<[{ now: Date }]>`SELECT clock_timestamp() AS now`;
    return clock.now;
}

export function activeBookingNights(now: Date): Prisma.BookingNightWhereInput {
    return {
        releasedAt: null,
        booking: {
            OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
        },
    };
}
