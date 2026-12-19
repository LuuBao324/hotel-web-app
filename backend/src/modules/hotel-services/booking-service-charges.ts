import type { Prisma } from '../../generated/prisma/client.js';

export async function serviceChargesVnd(tx: Prisma.TransactionClient, bookingId: string) {
    const [row] = await tx.$queryRaw<{ amount: string }[]>`
        SELECT COALESCE(SUM(unit_price_vnd::bigint * quantity), 0)::text AS amount
        FROM booking_service_requests WHERE booking_id = ${bookingId}::uuid AND charged_at IS NOT NULL AND reversed_at IS NULL`;
    return BigInt(row.amount);
}
