import type { Prisma } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';

export function activeMaintenance(start: Date, end: Date) {
    return { cancelledAt: null, startDate: { lt: end }, endDate: { gt: start } };
}

export async function assertRoomNotBlocked(
    tx: Prisma.TransactionClient,
    physicalRoomId: number,
    start: Date,
    end: Date,
) {
    const block = await tx.roomMaintenanceBlock.findFirst({
        where: { physicalRoomId, ...activeMaintenance(start, end) },
        select: { id: true },
    });
    if (block)
        throw new HttpError(
            409,
            'ROOM_UNDER_MAINTENANCE',
            'Choose another physical room. This room has maintenance during the stay.',
        );
}
