import type { Request, Response } from 'express';
import { z } from 'zod';
import type { createBookingService } from './bookings.service.js';

import { currentGuest, contactSchema } from '../guest-accounts/guest-account.routes.js';
import { bookingInputSchema } from './bookings.schemas.js';
import { HttpError } from '../../shared/errors/http-error.js';
type BookingService = ReturnType<typeof createBookingService>;

const deskBookingSchema = z
    .strictObject({
        source: z.enum(['WALK_IN', 'PHONE']),
        booking: bookingInputSchema,
    })
    .refine(({ booking }) => booking.paymentChoice === 'HOTEL');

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

            const guest = await currentGuest(req);
            const parsed = bookingInputSchema.safeParse(input);
            if (
                !parsed.success ||
                !contactSchema.safeParse(parsed.data.guest).success ||
                (guest !== null && parsed.data.guest.email !== guest.email)
            )
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Provide your name, contact number and email.',
                );
            const result = await bookingService.createBooking(parsed.data, key, guest?.id, req.ip);

            res.setHeader('Cache-Control', `no-store`);
            res.status(201).json({ data: result });
        },
        async createStaffBooking(req: Request, res: Response): Promise<void> {
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            const parsed = deskBookingSchema.safeParse(req.body);
            if (!parsed.success || !contactSchema.safeParse(parsed.data.booking.guest).success)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Check the reservation and guest details.',
                );
            const { source, booking } = parsed.data;
            const result = await bookingService.createBooking(
                booking,
                req.get('Idempotency-Key'),
                undefined,
                req.ip,
                { actorId: req.staff.id, source },
            );
            res.status(201).json({ data: result });
        },
    };
}
