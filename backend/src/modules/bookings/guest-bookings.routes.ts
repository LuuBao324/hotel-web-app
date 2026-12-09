import { Router } from 'express';
import type { PrismaClient, NotificationChannel } from '../../generated/prisma/client.js';
import { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { createGuestBookingsController } from './guest-bookings.controller.js';
import { createGuestBookingsService } from './guest-bookings.service.js';
import { requireWebOrigin } from '../identity/identity.middleware.js';

export function createGuestBookingsRouter(
    database: PrismaClient,
    secret: string,
    origin = 'http://127.0.0.1:5173',
    notificationChannel: NotificationChannel = 'LOCAL',
) {
    const router = Router();
    const limit = createPostgresRateLimiter(database, secret, 'guest-booking-read-limit');
    const controller = createGuestBookingsController(
        createGuestBookingsService(database, notificationChannel),
    );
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
    router.get(
        '/:id/cancellation-preview',
        async (req, _res, next) => {
            await limit('preview-ip', req.ip ?? 'unknown', 60);
            next();
        },
        controller.cancellationPreview,
    );
    router.post(
        '/:id/cancellation',
        requireWebOrigin(origin),
        async (req, _res, next) => {
            await limit('cancel-ip', req.ip ?? 'unknown', 20);
            next();
        },
        controller.cancel,
    );
    return router;
}
