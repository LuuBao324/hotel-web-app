import { Router } from 'express';
import { createBookingServicesController } from '../hotel-services/booking-services.controller.js';
import { createBookingServicesService } from '../hotel-services/booking-services.service.js';
import type { PrismaClient, NotificationChannel } from '../../generated/prisma/client.js';
import type { IdentityService } from '../identity/identity.service.js';
import { requireStaff, requireWebOrigin } from '../identity/identity.middleware.js';
import { createStaffCancellationService } from './staff-cancellation.service.js';
import { createStaffBookingsController } from './staff-bookings.controller.js';
import { createStaffBookingsService } from './staff-bookings.service.js';
import { createBookingOperationsService } from './booking-operations.service.js';
import { createBookingChangesService } from './booking-changes.service.js';
import { createPaymentsService } from '../payments/payments.service.js';
import { createPaymentsController } from '../payments/payments.controller.js';
import { createOnlinePaymentsController } from '../payments/online-payments.controller.js';
import { createOnlinePaymentsService } from '../payments/online-payments.service.js';
import type { VnpayConfig } from '../payments/vnpay.js';
import type { createBookingController } from './bookings.controller.js';

export function createStaffBookingsRouter(
    database: PrismaClient,
    identity: IdentityService,
    origin: string,
    createStaffBooking: ReturnType<typeof createBookingController>['createStaffBooking'],
    notificationChannel: NotificationChannel = 'LOCAL',
    vnpayConfig: VnpayConfig | null = null,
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
    const payments = createPaymentsController(
        createPaymentsService(database, Boolean(vnpayConfig)),
    );
    const online = createOnlinePaymentsController(
        createOnlinePaymentsService(database, vnpayConfig),
    );
    router.post('/:id/payment-attempts', requireWebOrigin(origin), online.staffCreate);
    const services = createBookingServicesController(createBookingServicesService(database));
    router.get('/service-worklist', services.worklist);
    router.get('/:id/services', services.list);
    router.post('/:id/services', requireWebOrigin(origin), services.create);
    router.post('/:id/services/:requestId/actions', requireWebOrigin(origin), services.action);
    router.get('/:id/payments', payments.read);
    router.post('/:id/payments', requireWebOrigin(origin), payments.collect);
    router.post(
        '/:id/refunds',
        requireStaff(identity, ['ADMIN']),
        requireWebOrigin(origin),
        payments.refund,
    );
    router.get('/overview', controller.overview);
    router.get('/room-night-report', controller.roomNightReport);
    router.get('/payment-report', requireStaff(identity, ['ADMIN']), controller.paymentReport);
    router.get('/', controller.list);
    router.post('/', requireWebOrigin(origin), createStaffBooking);
    router.post('/:id/change-quote', requireWebOrigin(origin), controller.changeQuote);
    router.post('/:id/stay-change', requireWebOrigin(origin), controller.changeStay);
    router.get('/:id/room-options', controller.roomOptions);
    router.post('/:id/operations', requireWebOrigin(origin), controller.applyOperation);
    router.get('/:id', controller.detail);
    router.get('/:id/cancellation-preview', controller.cancellationPreview);
    router.post('/:id/cancellation', requireWebOrigin(origin), controller.cancel);
    return router;
}
