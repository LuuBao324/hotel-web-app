import { Router } from 'express';
import type { PrismaClient, NotificationChannel } from '../../generated/prisma/client.js';
import { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { createGuestBookingsController } from './guest-bookings.controller.js';
import { createGuestBookingsService } from './guest-bookings.service.js';
import { requireWebOrigin } from '../identity/identity.middleware.js';
import { createOnlinePaymentsController } from '../payments/online-payments.controller.js';
import { createOnlinePaymentsService } from '../payments/online-payments.service.js';
import type { VnpayConfig } from '../payments/vnpay.js';

export function createGuestBookingsRouter(
    database: PrismaClient,
    secret: string,
    origin = 'http://127.0.0.1:5173',
    notificationChannel: NotificationChannel = 'LOCAL',
    vnpayConfig: VnpayConfig | null = null,
) {
    const router = Router();
    const online = createOnlinePaymentsController(
        createOnlinePaymentsService(database, vnpayConfig),
    );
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
        '/:id/payments',
        async (req, _res, next) => {
            await limit('payment-read-ip', req.ip ?? 'unknown', 60);
            next();
        },
        online.guestRead,
    );
    router.post(
        '/:id/payment-attempts',
        requireWebOrigin(origin),
        async (req, _res, next) => {
            await limit('payment-create-ip', req.ip ?? 'unknown', 20);
            next();
        },
        online.guestCreate,
    );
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
