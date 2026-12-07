import type { PrismaClient } from '../../generated/prisma/client.js';
import { createOutboxService } from './outbox.service.js';
import { NotificationFailure } from './notification-errors.js';
import { loadNotificationMessage, type NotificationMessage } from './notification-message.js';

export function createNotificationWorker(
    database: PrismaClient,
    deliver: (message: NotificationMessage) => Promise<void>,
) {
    const outbox = createOutboxService(database);
    return {
        async processOne(): Promise<'idle' | 'processed' | 'failed' | 'lease-lost'> {
            const event = await outbox.claim();
            if (!event) return 'idle';
            try {
                if (event.exhausted) throw new NotificationFailure('ATTEMPTS_EXHAUSTED');
                const message = await loadNotificationMessage(database, event);
                // No database transaction/row lock is held while delivery runs.
                await deliver(message);
            } catch (error) {
                const code =
                    error instanceof NotificationFailure ? error.code : 'PROCESSING_FAILED';
                return (await outbox.fail(event.id, event.leaseToken, code, event.attemptCount))
                    ? 'failed'
                    : 'lease-lost';
            }
            // If acknowledgement fails, the lease can expire and the same delivery ID is retried.
            return (await outbox.complete(event.id, event.leaseToken)) ? 'processed' : 'lease-lost';
        },
    };
}
