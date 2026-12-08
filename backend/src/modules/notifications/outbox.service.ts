import { randomUUID } from 'node:crypto';
import type { PrismaClient, NotificationChannel } from '../../generated/prisma/client.js';
import type { NotificationErrorCode } from './notification-errors.js';

export const MAX_NOTIFICATION_ATTEMPTS = 5;
export function createOutboxService(database: PrismaClient) {
    return {
        claim(channel: NotificationChannel = 'LOCAL', eventId: string | null = null) {
            const token = randomUUID();
            return database.$transaction(async (tx) => {
                const rows = await tx.$queryRaw<{ id: string; exhausted: boolean }[]>`
                    WITH candidate AS (
                        SELECT o.id, o.attempt_count FROM outbox_events o
                        WHERE o.processed_at IS NULL AND o.failed_at IS NULL
                            AND o.delivery_channel = ${channel}::notification_channel
                            AND (${eventId}::uuid IS NULL OR o.id = ${eventId}::uuid)
                            AND o.available_at <= clock_timestamp()
                            AND (o.lease_expires_at IS NULL OR o.lease_expires_at <= clock_timestamp())
                            AND NOT EXISTS (
                                SELECT 1 FROM outbox_events confirmation
                                WHERE o.event_type = 'BOOKING_CANCELLED'
                                    AND confirmation.booking_id = o.booking_id
                                    AND confirmation.event_type = 'BOOKING_CONFIRMED'
                                    AND confirmation.processed_at IS NULL
                            )
                        ORDER BY o.available_at, o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED
                    )
                    UPDATE outbox_events o SET
                        attempt_count = LEAST(o.attempt_count + 1, ${MAX_NOTIFICATION_ATTEMPTS}),
                        lease_token = ${token}::uuid,
                        lease_expires_at = clock_timestamp() + interval '60 seconds'
                    FROM candidate WHERE o.id = candidate.id
                    RETURNING o.id, candidate.attempt_count >= ${MAX_NOTIFICATION_ATTEMPTS} AS exhausted`;
                if (!rows[0]) return null;
                const event = await tx.outboxEvent.findUniqueOrThrow({ where: { id: rows[0].id } });
                return { ...event, leaseToken: token, exhausted: rows[0].exhausted };
            });
        },
        async complete(id: string, token: string): Promise<boolean> {
            const count = await database.$executeRaw`
                UPDATE outbox_events SET processed_at = clock_timestamp(), lease_token = NULL,
                    lease_expires_at = NULL, last_error_code = NULL
                WHERE id = ${id}::uuid AND lease_token = ${token}::uuid
                    AND lease_expires_at > clock_timestamp() AND processed_at IS NULL AND failed_at IS NULL`;
            return count === 1;
        },
        async fail(
            id: string,
            token: string,
            code: NotificationErrorCode,
            attempts: number,
            retryable = true,
        ): Promise<boolean> {
            const backoffSeconds = Math.min(900, 30 * 2 ** Math.max(0, attempts - 1));
            const count = await database.$executeRaw`
                UPDATE outbox_events SET
                    failed_at = CASE WHEN NOT ${retryable} OR attempt_count >= ${MAX_NOTIFICATION_ATTEMPTS} THEN clock_timestamp() ELSE NULL END,
                    available_at = clock_timestamp() + ${backoffSeconds} * interval '1 second',
                    lease_token = NULL, lease_expires_at = NULL, last_error_code = ${code}
                WHERE id = ${id}::uuid AND lease_token = ${token}::uuid
                    AND lease_expires_at > clock_timestamp() AND processed_at IS NULL AND failed_at IS NULL`;
            return count === 1;
        },
        async retryFailed(id: string): Promise<boolean> {
            const count = await database.$executeRaw`
                UPDATE outbox_events SET failed_at = NULL, attempt_count = 0, available_at = clock_timestamp(), last_error_code = NULL
                WHERE id = ${id}::uuid AND processed_at IS NULL AND failed_at IS NOT NULL AND lease_token IS NULL`;
            return count === 1;
        },
    };
}
