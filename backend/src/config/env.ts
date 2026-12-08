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
    NOTIFICATION_CHANNEL: z.enum(['LOCAL', 'RESEND']).default('LOCAL'),
    DATABASE_URL: z
        .string()
        .url()
        .refine(
            (value) => ['postgres:', 'postgresql:'].includes(new URL(value).protocol),
            'DATABASE_URL must use the PostgreSQL protocol.',
        ),
});

export const env = envSchema.parse(process.env);
if (env.NODE_ENV === 'production' && !env.WEB_ORIGIN.startsWith('https://')) {
    throw new Error('Production WEB_ORIGIN must use HTTPS.');
}
