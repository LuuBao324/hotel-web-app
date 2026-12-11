import type { Request, RequestHandler } from 'express';
import type { createGuestBookingsService } from './guest-bookings.service.js';
import {
    guestBookingParamsSchema,
    guestBookingQuerySchema,
    guestCancellationSchema,
} from './guest-bookings.schemas.js';
import { HttpError } from '../../shared/errors/http-error.js';

export function guestBookingCredentials(req: Request) {
    const bearer = req.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]+)$/);
    if (!bearer)
        throw new HttpError(
            401,
            'BOOKING_ACCESS_DENIED',
            'Verify your booking access to continue.',
        );
    const params = guestBookingParamsSchema.safeParse(req.params);
    if (!params.success || !guestBookingQuerySchema.safeParse(req.query).success)
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Use a valid booking ID without query parameters.',
        );
    return { id: params.data.id, token: bearer[1] };
}

export function createGuestBookingsController(
    service: ReturnType<typeof createGuestBookingsService>,
) {
    const detail: RequestHandler = async (req, res) => {
        const { id, token } = guestBookingCredentials(req);
        res.json({ data: await service.detail(id, token) });
    };
    const cancellationPreview: RequestHandler = async (req, res) => {
        const { id, token } = guestBookingCredentials(req);
        res.json({ data: await service.cancellationPreview(id, token) });
    };
    const cancel: RequestHandler = async (req, res) => {
        const { id, token } = guestBookingCredentials(req);
        if (!guestCancellationSchema.safeParse(req.body).success)
            throw new HttpError(
                422,
                'VALIDATION_ERROR',
                'Submit an empty JSON object to cancel this booking.',
            );
        res.json({ data: await service.cancel(id, token) });
    };
    return { detail, cancellationPreview, cancel };
}
