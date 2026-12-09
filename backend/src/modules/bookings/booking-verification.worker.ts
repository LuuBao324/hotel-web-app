import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { verificationToken } from './booking-verification.service.js';
import { NotificationFailure } from '../notifications/notification-errors.js';

export interface VerificationMessage {
    outboxId: string;
    to: string;
    subject: string;
    text: string;
}

type VerificationError =
    | 'ATTEMPTS_EXHAUSTED'
    | 'KEY_CHANGED'
    | 'GRANT_UNAVAILABLE'
    | 'LOCAL_DELIVERY_FAILED'
    | 'LOCAL_MESSAGE_CONFLICT'
    | 'PROCESSING_FAILED';

export function createVerificationWorker(
    database: PrismaClient,
    secret: string,
    origin: string,
    deliver: (message: VerificationMessage) => Promise<void>,
) {
    return {
        async processOne(): Promise<'idle' | 'processed' | 'failed' | 'lease-lost'> {
            const lease = randomUUID();
            const rows = await database.$queryRaw<
                { grantId: string; attemptCount: number; exhausted: boolean }[]
            >`
                WITH candidate AS (
                    SELECT grant_id, attempt_count FROM booking_verification_deliveries
                    WHERE processed_at IS NULL AND failed_at IS NULL AND available_at <= clock_timestamp()
                        AND (lease_expires_at IS NULL OR lease_expires_at <= clock_timestamp())
                    ORDER BY available_at, grant_id LIMIT 1 FOR UPDATE SKIP LOCKED
                )
                UPDATE booking_verification_deliveries d SET attempt_count = LEAST(d.attempt_count + 1, 5),
                    lease_token = ${lease}::uuid, lease_expires_at = clock_timestamp() + INTERVAL '60 seconds'
                FROM candidate WHERE d.grant_id = candidate.grant_id
                RETURNING d.grant_id AS "grantId", d.attempt_count AS "attemptCount", candidate.attempt_count >= 5 AS exhausted`;
            const event = rows[0];
            if (!event) return 'idle';
            let errorCode: VerificationError | null = null;
            let retryable = false;
            try {
                if (event.exhausted) errorCode = 'ATTEMPTS_EXHAUSTED';
                else {
                    const grant = await database.bookingAccessGrant.findUniqueOrThrow({
                        where: { id: event.grantId },
                        include: { booking: { select: { guestEmail: true, reference: true } } },
                    });
                    const token = verificationToken(secret, grant.id);
                    if (createHash('sha256').update(token).digest('hex') !== grant.tokenHash)
                        errorCode = 'KEY_CHANGED';
                    else {
                        const current = await database.$queryRaw<{ id: string }[]>`
                            SELECT g.id FROM booking_access_grants g JOIN booking_verification_deliveries d ON d.grant_id = g.id
                            WHERE g.id = ${grant.id}::uuid AND g.kind = 'VERIFICATION' AND g.consumed_at IS NULL AND g.revoked_at IS NULL
                                AND g.expires_at > clock_timestamp() AND d.lease_token = ${lease}::uuid
                                AND d.lease_expires_at > clock_timestamp() AND d.processed_at IS NULL AND d.failed_at IS NULL`;
                        if (!current.length) errorCode = 'GRANT_UNAVAILABLE';
                        else {
                            const link = new URL('/manage-booking', origin);
                            link.hash = `verification=${token}`;
                            await deliver({
                                outboxId: grant.id,
                                to: grant.booking.guestEmail,
                                subject: 'Verify access to your Serein booking',
                                text: `Verification for booking ${grant.booking.reference}\n\n${link.href}\n\nExpires at ${grant.expiresAt.toISOString()}. This link can be used once.\nDevelopment preview: the management page is not implemented yet; exchange the fragment token through the local API.`,
                            });
                        }
                    }
                }
            } catch (error) {
                errorCode =
                    error instanceof NotificationFailure &&
                    (error.code === 'LOCAL_DELIVERY_FAILED' ||
                        error.code === 'LOCAL_MESSAGE_CONFLICT')
                        ? error.code
                        : 'PROCESSING_FAILED';
                retryable = errorCode !== 'LOCAL_MESSAGE_CONFLICT';
            }
            if (errorCode) {
                const changed = await database.$executeRaw`
                    UPDATE booking_verification_deliveries SET
                        failed_at = CASE WHEN NOT ${retryable} OR attempt_count >= 5 THEN clock_timestamp() ELSE NULL END,
                        available_at = clock_timestamp() + INTERVAL '30 seconds', last_error_code = ${errorCode}, lease_token = NULL, lease_expires_at = NULL
                    WHERE grant_id = ${event.grantId}::uuid AND lease_token = ${lease}::uuid AND lease_expires_at > clock_timestamp()
                        AND processed_at IS NULL AND failed_at IS NULL`;
                return changed === 1 ? 'failed' : 'lease-lost';
            }
            const changed = await database.$executeRaw`
                UPDATE booking_verification_deliveries SET processed_at = clock_timestamp(), lease_token = NULL, lease_expires_at = NULL, last_error_code = NULL
                WHERE grant_id = ${event.grantId}::uuid AND lease_token = ${lease}::uuid AND lease_expires_at > clock_timestamp()
                    AND processed_at IS NULL AND failed_at IS NULL`;
            return changed === 1 ? 'processed' : 'lease-lost';
        },
    };
}
