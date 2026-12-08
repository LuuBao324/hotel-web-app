import type { RequestHandler } from 'express';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPostgresRateLimiter } from '../shared/postgres-rate-limit.js';

export function createBookingThrottle(
    database: PrismaClient,
    secret: string,
    limit: number,
): RequestHandler {
    const rateLimit = createPostgresRateLimiter(database, secret, 'booking-limit');
    return async (req, _res, next) => {
        await rateLimit('create-ip', req.ip ?? 'unknown', limit);
        next();
    };
}
