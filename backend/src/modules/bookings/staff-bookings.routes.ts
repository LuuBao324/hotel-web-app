import { Router } from 'express';
import type { PrismaClient, NotificationChannel } from '../../generated/prisma/client.js';
import type { IdentityService } from '../identity/identity.service.js';
import { requireStaff, requireWebOrigin } from '../identity/identity.middleware.js';
import { createStaffCancellationService } from './staff-cancellation.service.js';
import { createStaffBookingsController } from './staff-bookings.controller.js';
import { createStaffBookingsService } from './staff-bookings.service.js';
import { createBookingOperationsService } from './booking-operations.service.js';
import { bookingOperationSchema, roomOptionsQuery } from './booking-operations.schemas.js';
import { staffBookingParamsSchema } from './staff-bookings.schemas.js';
import { HttpError } from '../../shared/errors/http-error.js';

export function createStaffBookingsRouter(
    database: PrismaClient,
    identity: IdentityService,
    origin: string,
    notificationChannel: NotificationChannel = 'LOCAL',
) {
    const router = Router();
    const operations = createBookingOperationsService(database);
    const controller = createStaffBookingsController(
        createStaffBookingsService(database),
        createStaffCancellationService(database, notificationChannel),
    );
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    router.use(requireStaff(identity, ['ADMIN', 'RECEPTIONIST']));
    router.get('/overview', controller.overview);
    router.get('/', controller.list);
    router.get('/:id/room-options', async (req, res) => {
        const params = staffBookingParamsSchema.safeParse(req.params);
        const query = roomOptionsQuery.safeParse(req.query);
        if (!params.success || !query.success)
            throw new HttpError(422, 'VALIDATION_ERROR', 'Use a valid booking ID and room cursor.');
        res.json(await operations.roomOptions(params.data.id, query.data.cursor));
    });
    router.post('/:id/operations', requireWebOrigin(origin), async (req, res) => {
        const params = staffBookingParamsSchema.safeParse(req.params);
        const body = bookingOperationSchema.safeParse(req.body);
        if (!params.success || !body.success || Object.keys(req.query).length > 0)
            throw new HttpError(
                422,
                'VALIDATION_ERROR',
                'Provide a valid booking action, reviewed version, operation ID and reason.',
            );
        if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
        res.json({ data: await operations.apply(params.data.id, body.data, req.staff.id) });
    });
    router.get('/:id', controller.detail);
    router.get('/:id/cancellation-preview', controller.cancellationPreview);
    router.post('/:id/cancellation', requireWebOrigin(origin), controller.cancel);
    return router;
}
