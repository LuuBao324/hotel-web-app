import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { requireWebOrigin } from '../identity/identity.middleware.js';
import { createBookingAccessService } from './booking-access.service.js';
import { createBookingVerificationService } from './booking-verification.service.js';
import { createBookingVerificationController } from './booking-verification.controller.js';

export function createBookingVerificationRouter(
    database: PrismaClient,
    secret: string,
    origin: string,
) {
    const router = Router();
    const controller = createBookingVerificationController(
        createBookingVerificationService(database, secret),
        createBookingAccessService(database),
    );
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    const webOrigin = requireWebOrigin(origin);
    router.post('/verification-requests', webOrigin, controller.request);
    router.post('/verification-exchanges', webOrigin, controller.exchange);
    return router;
}
