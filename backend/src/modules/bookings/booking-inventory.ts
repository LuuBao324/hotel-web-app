import type { Prisma } from '../../generated/prisma/client.js';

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
