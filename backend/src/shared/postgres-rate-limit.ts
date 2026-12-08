import { createHmac } from 'node:crypto';
import type { PrismaClient } from '../generated/prisma/client.js';
import { HttpError } from './errors/http-error.js';

export function createPostgresRateLimiter(
    database: PrismaClient,
    secret: string,
    namespace = 'auth-limit',
) {
    return async (scope: string, value: string, limit: number): Promise<void> => {
        const key = createHmac('sha256', secret)
            .update(`${namespace}:${scope}:${value}`)
            .digest('hex');
        // Keep the existing operational table/key namespace compatible with staff authentication.
        const rows = await database.$queryRaw<{ attempts: number }[]>`
            INSERT INTO auth_rate_limits (key, attempts, window_start)
            VALUES (${key}, 1, CURRENT_TIMESTAMP)
            ON CONFLICT (key) DO UPDATE SET
                attempts = CASE WHEN auth_rate_limits.window_start <= CURRENT_TIMESTAMP - INTERVAL '15 minutes'
                    THEN 1 ELSE LEAST(auth_rate_limits.attempts + 1, ${limit + 1}) END,
                window_start = CASE WHEN auth_rate_limits.window_start <= CURRENT_TIMESTAMP - INTERVAL '15 minutes'
                    THEN CURRENT_TIMESTAMP ELSE auth_rate_limits.window_start END
            RETURNING attempts`;
        if (rows[0].attempts > limit)
            throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Try again later.');
    };
}
