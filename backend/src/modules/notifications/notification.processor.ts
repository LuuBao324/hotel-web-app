import { env } from '../../config/env.js';
import { prisma } from '../../config/database.js';
import { startPollingWorker } from '../../shared/polling-worker.js';
import { createNotificationWorker } from './notification-worker.js';
import { createResendDelivery } from './resend-delivery.js';
import { readResendConfig } from './resend.config.js';

export function startNotificationProcessor() {
    if (!env.NOTIFICATION_WORKER_ENABLED) return;
    const worker = createNotificationWorker(
        prisma,
        createResendDelivery(prisma, readResendConfig(process.env)),
        { channel: 'RESEND' },
    );
    console.log('Automatic booking notification processing enabled.');
    return startPollingWorker(() => worker.processOne(), {
        onError: () =>
            console.error(
                'Booking notification processing interrupted; pending work remains in PostgreSQL.',
            ),
    });
}
