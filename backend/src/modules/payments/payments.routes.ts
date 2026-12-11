import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { VnpayConfig } from './vnpay.js';
import { createOnlinePaymentsService } from './online-payments.service.js';
import { createOnlinePaymentsController } from './online-payments.controller.js';
export function createPaymentsRouter(
    database: PrismaClient,
    config: VnpayConfig | null,
    webOrigin: string,
) {
    const router = Router();
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        next();
    });
    const controller = createOnlinePaymentsController(
        createOnlinePaymentsService(database, config),
    );
    router.get('/vnpay/ipn', controller.ipn);
    // Return is informational only. Do not forward provider query data or settle payment here.
    router.get('/vnpay/return', (_req, res) => {
        res.redirect(303, `${webOrigin}/payment-result`);
    });
    return router;
}
