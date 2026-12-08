import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { NotificationMessage } from './notification-message.js';
import { NotificationFailure } from './notification-errors.js';

export function createResendDelivery(
    database: PrismaClient,
    config: { apiKey: string; fromEmail: string },
    fetcher: typeof fetch = fetch,
) {
    return async (message: NotificationMessage, context: { leaseToken: string }): Promise<void> => {
        const payload = {
            from: `Serein Saigon <${config.fromEmail}>`,
            to: [message.to],
            subject: message.subject,
            text: message.text,
        };
        // Freeze credentials as well as content: another Resend account has a different deduplication scope.
        const digest = createHash('sha256')
            .update(JSON.stringify([config.apiKey, payload]))
            .digest('hex');
        const accepted = await database.$transaction(async (tx) => {
            const locks = await tx.$queryRaw<{ valid_lease: boolean; expired: boolean }[]>`
                SELECT (lease_token = ${context.leaseToken}::uuid AND lease_expires_at > clock_timestamp()
                    AND processed_at IS NULL AND failed_at IS NULL AND delivery_channel = 'RESEND') AS valid_lease,
                    (delivery_started_at IS NOT NULL AND clock_timestamp() >= delivery_started_at + interval '23 hours') AS expired
                FROM outbox_events WHERE id = ${message.outboxId}::uuid FOR UPDATE`;
            if (!locks[0]?.valid_lease) throw new NotificationFailure('LEASE_LOST', false);
            const event = await tx.outboxEvent.findUniqueOrThrow({
                where: { id: message.outboxId },
            });
            if (event.providerMessageId) return true;
            if (event.requestDigest !== null && event.requestDigest !== digest)
                throw new NotificationFailure('PROVIDER_CONFIG_CHANGED', false);
            // Resend deduplicates for 24 hours. Stop early, including on manual retries after a long outage.
            if (locks[0].expired) throw new NotificationFailure('PROVIDER_REVIEW_REQUIRED', false);
            await tx.$executeRaw`UPDATE outbox_events SET request_digest = ${digest}, delivery_started_at = COALESCE(delivery_started_at, clock_timestamp()) WHERE id = ${message.outboxId}::uuid`;
            return false;
        });
        if (accepted) return;
        let response: Response;
        try {
            response = await fetcher('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${config.apiKey}`,
                    'Content-Type': 'application/json',
                    'Idempotency-Key': `hotel-notification/${message.outboxId}`,
                },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(20000),
                redirect: 'error',
            });
        } catch {
            throw new NotificationFailure('RESEND_UNAVAILABLE');
        }
        if (!response.ok) {
            // Never log or persist provider response bodies, recipient addresses or credentials.
            let retryable = response.status === 429 || response.status >= 500;
            if (response.status === 409) {
                try {
                    const concurrent = z
                        .object({ name: z.literal('concurrent_idempotent_requests') })
                        .safeParse(await response.json());
                    retryable = concurrent.success;
                } catch {
                    retryable = false;
                }
            }
            throw new NotificationFailure(
                retryable ? 'RESEND_UNAVAILABLE' : 'RESEND_REJECTED',
                retryable,
            );
        }
        let result: unknown;
        try {
            result = await response.json();
        } catch {
            throw new NotificationFailure('RESEND_UNAVAILABLE');
        }
        const receipt = z.object({ id: z.uuid() }).safeParse(result);
        if (!receipt.success) throw new NotificationFailure('RESEND_UNAVAILABLE');
        // Save acceptance even if a slow sender lost its lease; the immutable digest prevents a different payload.
        const saved = await database.$executeRaw`
            UPDATE outbox_events SET provider_message_id = ${receipt.data.id}::uuid
            WHERE id = ${message.outboxId}::uuid AND delivery_channel = 'RESEND' AND request_digest = ${digest}
                AND (provider_message_id IS NULL OR provider_message_id = ${receipt.data.id}::uuid)`;
        if (saved !== 1) throw new NotificationFailure('PROVIDER_REVIEW_REQUIRED', false);
    };
}
