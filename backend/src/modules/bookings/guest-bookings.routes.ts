import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { createGuestBookingsController } from './guest-bookings.controller.js';
import { createGuestBookingsService } from './guest-bookings.service.js';

export function createGuestBookingsRouter(database: PrismaClient, secret: string) {
    const router = Router();
    const limit = createPostgresRateLimiter(database, secret, 'guest-booking-read-limit');
    const controller = createGuestBookingsController(createGuestBookingsService(database));
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        res.vary('Authorization');
        res.setHeader('Referrer-Policy', 'no-referrer');
        next();
    });
    router.get(
        '/:id',
        async (req, _res, next) => {
            await limit('read-ip', req.ip ?? 'unknown', 60);
            next();
        },
        controller.detail,
    );
    return router;
}
