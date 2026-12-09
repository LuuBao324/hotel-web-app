import { createHash } from 'node:crypto';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { NotificationFailure } from '../notifications/notification-errors.js';
import { sendResendEmail } from '../notifications/resend-transport.js';
import type { VerificationMessage } from './booking-verification.worker.js';

export function createVerificationResendDelivery(
    database: PrismaClient,
    config: { apiKey: string; fromEmail: string },
    fetcher: typeof fetch = fetch,
) {
    return async (message: VerificationMessage, context: { leaseToken: string }): Promise<void> => {
        const payload = {
            from: `Serein Saigon <${config.fromEmail}>`,
            to: [message.to],
            subject: message.subject,
            text: message.text,
        };
        const digest = createHash('sha256')
            .update(JSON.stringify([config.apiKey, payload]))
            .digest('hex');
        const accepted = await database.$transaction(async (tx) => {
            // Recheck after acquiring the delivery lock: the worker preflight may now be stale.
            const rows = await tx.$queryRaw<{ valid: boolean; expired: boolean }[]>`
                SELECT (d.lease_token = ${context.leaseToken}::uuid AND d.lease_expires_at > clock_timestamp()
                    AND d.processed_at IS NULL AND d.failed_at IS NULL AND d.delivery_channel = 'RESEND') AS valid,
                    (d.delivery_started_at IS NOT NULL AND clock_timestamp() >= d.delivery_started_at + INTERVAL '23 hours') AS expired
                FROM booking_verification_deliveries d WHERE d.grant_id = ${message.outboxId}::uuid FOR UPDATE`;
            if (!rows[0]?.valid) throw new NotificationFailure('LEASE_LOST', false);
            const delivery = await tx.bookingVerificationDelivery.findUniqueOrThrow({
                where: { grantId: message.outboxId },
            });
            if (delivery.providerMessageId) return true;
            if (delivery.requestDigest !== null && delivery.requestDigest !== digest)
                throw new NotificationFailure('PROVIDER_CONFIG_CHANGED', false);
            if (rows[0].expired) throw new NotificationFailure('PROVIDER_REVIEW_REQUIRED', false);
            const grants = await tx.$queryRaw<{ id: string }[]>`
                SELECT id FROM booking_access_grants WHERE id = ${message.outboxId}::uuid
                    AND kind = 'VERIFICATION' AND consumed_at IS NULL AND revoked_at IS NULL
                    AND expires_at > clock_timestamp()`;
            if (!grants.length) throw new NotificationFailure('GRANT_UNAVAILABLE', false);
            await tx.$executeRaw`
                UPDATE booking_verification_deliveries SET request_digest = ${digest},
                    delivery_started_at = COALESCE(delivery_started_at, clock_timestamp())
                WHERE grant_id = ${message.outboxId}::uuid`;
            return false;
        });
        if (accepted) return;
        const providerId = await sendResendEmail(
            config.apiKey,
            payload,
            `hotel-verification/${message.outboxId}`,
            fetcher,
        );
        // Provider acceptance is durable even when this sender's worker lease expired during I/O.
        const saved = await database.$executeRaw`
            UPDATE booking_verification_deliveries SET provider_message_id = ${providerId}::uuid
            WHERE grant_id = ${message.outboxId}::uuid AND delivery_channel = 'RESEND' AND request_digest = ${digest}
                AND (provider_message_id IS NULL OR provider_message_id = ${providerId}::uuid)`;
        if (saved !== 1) throw new NotificationFailure('PROVIDER_REVIEW_REQUIRED', false);
    };
}
