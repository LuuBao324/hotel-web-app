import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    STAFF_JWT_SECRET: z.string().min(64),
    WEB_ORIGIN: z
        .url()
        .refine((value) => {
            const url = new URL(value);
            return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
        }, 'WEB_ORIGIN must be an exact HTTP(S) origin without a trailing slash.')
        .default('http://127.0.0.1:5173'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    SERVE_FRONTEND: z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(1).default(0),
    BOOKING_RATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(20),
    NOTIFICATION_CHANNEL: z.enum(['LOCAL', 'RESEND']).default('LOCAL'),
    GUEST_VERIFICATION_ENABLED: z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    GUEST_VERIFICATION_SECRET: z.string().min(64).optional(),
    DATABASE_URL: z
        .string()
        .url()
        .refine(
            (value) => ['postgres:', 'postgresql:'].includes(new URL(value).protocol),
            'DATABASE_URL must use the PostgreSQL protocol.',
        ),
});

export const env = envSchema.parse({
    ...process.env,
    WEB_ORIGIN: process.env.WEB_ORIGIN ?? process.env.RENDER_EXTERNAL_URL,
});
if (env.NODE_ENV === 'production' && !env.WEB_ORIGIN.startsWith('https://')) {
    throw new Error('Production WEB_ORIGIN must use HTTPS.');
}
if (
    env.GUEST_VERIFICATION_ENABLED &&
    (env.NODE_ENV === 'production' ||
        !env.GUEST_VERIFICATION_SECRET ||
        !['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.DATABASE_URL).hostname))
) {
    throw new Error(
        'Guest verification preview requires a development/test environment, a loopback database and GUEST_VERIFICATION_SECRET.',
    );
}
