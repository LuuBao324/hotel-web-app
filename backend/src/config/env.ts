import 'dotenv/config';
import { z } from 'zod';
import { readResendConfig } from '../modules/notifications/resend.config.js';
import { readVnpayConfig } from '../modules/payments/vnpay.js';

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
    GOOGLE_CLIENT_ID: z.string().endsWith('.apps.googleusercontent.com').optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    BIND_HOST: z.enum(['127.0.0.1', '0.0.0.0']).optional(),
    SERVE_FRONTEND: z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(1).default(0),
    BOOKING_RATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(20),
    NOTIFICATION_CHANNEL: z.enum(['LOCAL', 'RESEND']).default('LOCAL'),
    STAFF_RECOVERY_EMAIL_ENABLED: z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    HOTEL_AI_ENABLED: z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    HOTEL_AI_PROVIDER: z.enum(['openai', 'gemini']).default('openai'),
    GEMINI_API_KEY: z.string().trim().min(1).optional(),
    HOTEL_AI_MODEL: z.string().trim().min(1).max(100).optional(),
    OPENAI_API_KEY: z.string().trim().min(1).optional(),
    CHAT_ENABLED: z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    NOTIFICATION_WORKER_ENABLED: z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    GUEST_VERIFICATION_CHANNEL: z.enum(['LOCAL', 'RESEND']).default('LOCAL'),
    GUEST_VERIFICATION_WORKER_ENABLED: z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    GUEST_VERIFICATION_ENABLED: z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    GUEST_VERIFICATION_SECRET: z.string().min(64).optional(),
    AVAILABILITY_REDIS_URL: z
        .url()
        .refine(
            (value) => ['redis:', 'rediss:'].includes(new URL(value).protocol),
            'AVAILABILITY_REDIS_URL must use the Redis protocol.',
        )
        .optional(),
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
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID?.trim() || undefined,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET?.trim() || undefined,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY?.trim() || undefined,
    HOTEL_AI_MODEL: process.env.HOTEL_AI_MODEL?.trim() || undefined,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY?.trim() || undefined,
    WEB_ORIGIN: process.env.WEB_ORIGIN ?? process.env.RENDER_EXTERNAL_URL,
});
if (env.NODE_ENV === 'production' && !env.WEB_ORIGIN.startsWith('https://')) {
    throw new Error('Production WEB_ORIGIN must use HTTPS.');
}
if (
    env.STAFF_RECOVERY_EMAIL_ENABLED &&
    env.NOTIFICATION_CHANNEL === 'LOCAL' &&
    (env.NODE_ENV === 'production' ||
        !['localhost', '127.0.0.1', '[::1]', 'postgres'].includes(
            new URL(env.DATABASE_URL).hostname,
        ))
) {
    throw new Error('Staff recovery email requires RESEND outside local development.');
}
if (env.GUEST_VERIFICATION_ENABLED && !env.GUEST_VERIFICATION_SECRET) {
    throw new Error('Guest verification requires GUEST_VERIFICATION_SECRET.');
}
if (
    env.GUEST_VERIFICATION_ENABLED &&
    env.NODE_ENV !== 'production' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.DATABASE_URL).hostname)
) {
    throw new Error('Development/test guest verification requires a loopback database.');
}
if (
    env.GUEST_VERIFICATION_ENABLED &&
    env.NODE_ENV === 'production' &&
    (env.GUEST_VERIFICATION_CHANNEL !== 'RESEND' || !env.GUEST_VERIFICATION_WORKER_ENABLED)
) {
    throw new Error('Production guest verification requires RESEND and its automatic worker.');
}
if (env.NOTIFICATION_WORKER_ENABLED && env.NOTIFICATION_CHANNEL !== 'RESEND') {
    throw new Error('The automatic notification worker requires the RESEND channel.');
}
if (env.GUEST_VERIFICATION_WORKER_ENABLED) {
    if (!env.GUEST_VERIFICATION_ENABLED || env.GUEST_VERIFICATION_CHANNEL !== 'RESEND') {
        throw new Error(
            'The automatic verification worker requires enabled RESEND guest verification.',
        );
    }
}
if (env.GUEST_VERIFICATION_WORKER_ENABLED || env.NOTIFICATION_WORKER_ENABLED) {
    // Validate before listening or claiming work. Never include credentials in startup errors.
    readResendConfig(process.env);
}
function readHotelAssistantConfig() {
    if (!env.HOTEL_AI_ENABLED) return undefined;
    const provider = env.HOTEL_AI_PROVIDER;
    const keyName = provider === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY';
    const apiKey = env[keyName];
    if (!apiKey || !env.HOTEL_AI_MODEL) {
        throw new Error(`Hotel AI requires ${keyName} and HOTEL_AI_MODEL.`);
    }
    if (provider === 'gemini' && !/^gemini-[a-z0-9][a-z0-9._-]*$/i.test(env.HOTEL_AI_MODEL)) {
        throw new Error('HOTEL_AI_MODEL must be a Gemini model ID when Gemini is selected.');
    }
    return { provider, apiKey, model: env.HOTEL_AI_MODEL };
}
export const hotelAssistantConfig = readHotelAssistantConfig();
export const vnpayConfig = readVnpayConfig(process.env, env.WEB_ORIGIN);
