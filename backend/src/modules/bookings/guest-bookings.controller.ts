import type { RequestHandler } from 'express';
import type { createGuestBookingsService } from './guest-bookings.service.js';
import { guestBookingParamsSchema, guestBookingQuerySchema } from './guest-bookings.schemas.js';
import { HttpError } from '../../shared/errors/http-error.js';

export function createGuestBookingsController(
    service: ReturnType<typeof createGuestBookingsService>,
) {
    const detail: RequestHandler = async (req, res) => {
        const bearer = req.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]+)$/);
        if (!bearer)
            throw new HttpError(
                401,
                'BOOKING_ACCESS_DENIED',
                'Verify your booking access to continue.',
            );
        const params = guestBookingParamsSchema.safeParse(req.params);
        const query = guestBookingQuerySchema.safeParse(req.query);
        if (!params.success || !query.success)
            throw new HttpError(
                422,
                'VALIDATION_ERROR',
                'Use a valid booking ID without query parameters.',
            );
        res.json({ data: await service.detail(params.data.id, bearer[1]) });
    };
    return { detail };
}
