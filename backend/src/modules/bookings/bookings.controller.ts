import type { Request, Response } from 'express';
import type { createBookingService } from './bookings.service.js';

type BookingService = ReturnType<typeof createBookingService>;

export function createBookingController(bookingService: BookingService) {
    return {
        getPolicy(req: Request, res: Response): void {
            const policy = bookingService.getPolicy(req.query.checkIn);
            res.setHeader('Cache-Control', 'no-store');
            res.status(200).json({ data: policy });
        },
        async createBooking(req: Request, res: Response): Promise<void> {
            const input: unknown = req.body;
            const key = req.get('Idempotency-Key');

            const result = await bookingService.createBooking(input, key);

            res.setHeader('Cache-Control', `no-store`);
            res.status(201).json({ data: result });
        },
    };
}
