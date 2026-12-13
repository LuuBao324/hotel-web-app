import { Router, type RequestHandler } from 'express';
import type { createBookingController } from './bookings.controller.js';

import { requireWebOrigin } from '../identity/identity.middleware.js';
import { env } from '../../config/env.js';
type BookingController = ReturnType<typeof createBookingController>;

export function createBookingRoute(controller: BookingController, throttle: RequestHandler) {
    const router = Router();

    router.get('/policy', controller.getPolicy);
    router.post('/', requireWebOrigin(env.WEB_ORIGIN), throttle, controller.createBooking);

    return router;
}
