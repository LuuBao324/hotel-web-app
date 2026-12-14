import { Router } from 'express';
import type { NotificationChannel, PrismaClient } from '../../generated/prisma/client.js';
import { decodeVnpayReference, verifyVnpayQuery, type VnpayConfig } from './vnpay.js';
import { createOnlinePaymentsService } from './online-payments.service.js';
import { createOnlinePaymentsController } from './online-payments.controller.js';
export function createPaymentsRouter(
    database: PrismaClient,
    config: VnpayConfig | null,
    webOrigin: string,
    notificationChannel: NotificationChannel = 'LOCAL',
) {
    const router = Router();
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        next();
    });
    const controller = createOnlinePaymentsController(
        createOnlinePaymentsService(database, config, notificationChannel),
    );
    router.get('/vnpay/ipn', controller.ipn);
    router.get('/vnpay/checkouts/:id', controller.checkoutStatus);
    // The attempt ID only correlates the two browser tabs. IPN owns settlement.
    router.get('/vnpay/return', (req, res) => {
        const verified = config && verifyVnpayQuery(req.query, config);
        const attempt = verified && decodeVnpayReference(verified.vnp_TxnRef);
        res.redirect(303, `${webOrigin}/payment-result${attempt ? `#attempt=${attempt}` : ''}`);
    });
    return router;
}
