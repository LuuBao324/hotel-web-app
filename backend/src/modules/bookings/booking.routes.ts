import { Router } from 'express';
import type { createBookingController } from './bookings.controller.js';

type BookingController = ReturnType<typeof createBookingController>;

export function createBookingRoute(controller: BookingController) {
    const router = Router();

    router.post('/', controller.createBooking);

    return router;
}
