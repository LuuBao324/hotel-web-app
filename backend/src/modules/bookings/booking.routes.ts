import { Router, type RequestHandler } from 'express';
import type { createBookingController } from './bookings.controller.js';

type BookingController = ReturnType<typeof createBookingController>;

export function createBookingRoute(controller: BookingController, throttle: RequestHandler) {
    const router = Router();

    router.get('/policy', controller.getPolicy);
    router.post('/', throttle, controller.createBooking);

    return router;
}
