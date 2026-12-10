import { Router } from 'express';
import type { PrismaClient, NotificationChannel } from '../../generated/prisma/client.js';
import type { IdentityService } from '../identity/identity.service.js';
import { requireStaff, requireWebOrigin } from '../identity/identity.middleware.js';
import { createStaffCancellationService } from './staff-cancellation.service.js';
import { createStaffBookingsController } from './staff-bookings.controller.js';
import { createStaffBookingsService } from './staff-bookings.service.js';
import { createBookingOperationsService } from './booking-operations.service.js';
import { createBookingChangesService } from './booking-changes.service.js';

export function createStaffBookingsRouter(
    database: PrismaClient,
    identity: IdentityService,
    origin: string,
    notificationChannel: NotificationChannel = 'LOCAL',
) {
    const router = Router();
    const controller = createStaffBookingsController(
        createStaffBookingsService(database),
        createStaffCancellationService(database, notificationChannel),
        createBookingOperationsService(database),
        createBookingChangesService(database),
    );
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    router.use(requireStaff(identity, ['ADMIN', 'RECEPTIONIST']));
    router.get('/overview', controller.overview);
    router.get('/', controller.list);
    router.post('/:id/change-quote', requireWebOrigin(origin), controller.changeQuote);
    router.post('/:id/stay-change', requireWebOrigin(origin), controller.changeStay);
    router.get('/:id/room-options', controller.roomOptions);
    router.post('/:id/operations', requireWebOrigin(origin), controller.applyOperation);
    router.get('/:id', controller.detail);
    router.get('/:id/cancellation-preview', controller.cancellationPreview);
    router.post('/:id/cancellation', requireWebOrigin(origin), controller.cancel);
    return router;
}
