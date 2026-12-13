import { createHmac, randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { NotificationChannel } from '../../generated/prisma/enums.js';
import { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { issueVerificationGrant } from './booking-access.service.js';
import { verificationRequestSchema } from './booking-verification.schemas.js';
import { HttpError } from '../../shared/errors/http-error.js';

// The worker reconstructs the same credential after a crash; only its hash is stored.
export function verificationToken(secret: string, grantId: string): string {
    return `bv1_${createHmac('sha256', secret).update(`booking-verification-v1:${grantId}`).digest('base64url')}`;
}

export function createBookingVerificationService(
    database: PrismaClient,
    secret: string,
    channel: NotificationChannel = 'LOCAL',
) {
    const limit = createPostgresRateLimiter(database, secret, 'guest-verification-limit');
    return {
        async request(raw: unknown, ip: string): Promise<void> {
            await limit('request-ip', ip, 10);
            const parsed = verificationRequestSchema.safeParse(raw);
            if (!parsed.success)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Provide a valid booking reference and email.',
                );
            const { reference, email } = parsed.data;
            await limit('request-pair', `${reference}:${email}`, 3);
            await database.$transaction(async (tx) => {
                const matches = await tx.$queryRaw<{ id: string }[]>`
                    SELECT id FROM bookings WHERE reference = ${reference} AND lower(guest_email) = ${email}
                        AND NOT EXISTS (SELECT 1 FROM booking_view_links WHERE booking_id = bookings.id) FOR UPDATE`;
                if (!matches[0]) return;
                const id = randomUUID();
                await issueVerificationGrant(tx, matches[0].id, {
                    id,
                    token: verificationToken(secret, id),
                });
                // Use the database default clock, rather than Prisma's application-side timestamp.
                await tx.$executeRaw`INSERT INTO booking_verification_deliveries (grant_id, delivery_channel) VALUES (${id}::uuid, ${channel}::notification_channel)`;
            });
        },
        async limitExchange(ip: string): Promise<void> {
            await limit('exchange-ip', ip, 30);
        },
    };
}
