import type { PrismaClient, NotificationChannel } from '../../generated/prisma/client.js';
import { createBookingCancellationService } from './booking-cancellation.service.js';

export function createStaffCancellationService(
    database: PrismaClient,
    notificationChannel: NotificationChannel = 'LOCAL',
) {
    const cancellation = createBookingCancellationService(database, notificationChannel);
    return {
        preview(id: string) {
            return cancellation.preview(id, { kind: 'STAFF' });
        },
        cancel(id: string, reason: string, staffId: string) {
            return cancellation.cancel(id, reason, { kind: 'STAFF', staffId });
        },
    };
}
