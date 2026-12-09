import { env } from '../../config/env.js';
import { prisma } from '../../config/database.js';
import { startPollingWorker } from '../../shared/polling-worker.js';
import { readResendConfig } from '../notifications/resend.config.js';
import { createVerificationResendDelivery } from './booking-verification.resend-delivery.js';
import { createVerificationWorker } from './booking-verification.worker.js';

export function startVerificationProcessor() {
    if (!env.GUEST_VERIFICATION_WORKER_ENABLED || !env.GUEST_VERIFICATION_SECRET) return;
    const worker = createVerificationWorker(
        prisma,
        env.GUEST_VERIFICATION_SECRET,
        env.WEB_ORIGIN,
        createVerificationResendDelivery(prisma, readResendConfig(process.env)),
        { channel: 'RESEND' },
    );
    console.log('Automatic verification processing enabled.');
    return startPollingWorker(() => worker.processOne(), {
        onError: () =>
            console.error(
                'Verification processing interrupted; pending work remains in PostgreSQL.',
            ),
    });
}
