import type { RequestHandler } from 'express';
import type { createBookingVerificationService } from './booking-verification.service.js';
import type { createBookingAccessService } from './booking-access.service.js';
import { verificationExchangeSchema } from './booking-verification.schemas.js';
import { HttpError } from '../../shared/errors/http-error.js';

export function createBookingVerificationController(
    service: ReturnType<typeof createBookingVerificationService>,
    access: ReturnType<typeof createBookingAccessService>,
) {
    const request: RequestHandler = async (req, res) => {
        await service.request(req.body, req.ip ?? 'unknown');
        res.status(202).json({
            data: {
                message:
                    'If the booking details match, verification instructions will be sent to the recorded email.',
            },
        });
    };
    const exchange: RequestHandler = async (req, res) => {
        await service.limitExchange(req.ip ?? 'unknown');
        const parsed = verificationExchangeSchema.safeParse(req.body);
        if (!parsed.success)
            throw new HttpError(
                401,
                'BOOKING_ACCESS_DENIED',
                'Verify your booking access to continue.',
            );
        const session = await access.exchangeVerification(parsed.data.token);
        res.json({
            data: {
                bookingId: session.bookingId,
                accessToken: session.token,
                tokenType: 'Bearer',
                expiresAt: session.expiresAt,
            },
        });
    };
    return { request, exchange };
}
