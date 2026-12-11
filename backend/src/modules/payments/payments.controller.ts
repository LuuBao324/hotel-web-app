import type { Request, Response } from 'express';
import { HttpError } from '../../shared/errors/http-error.js';
import type { createPaymentsService } from './payments.service.js';
import { paymentInput, paymentParams } from './payments.schemas.js';

export function createPaymentsController(service: ReturnType<typeof createPaymentsService>) {
    function id(req: Request) {
        const parsed = paymentParams.safeParse(req.params);
        if (!parsed.success || Object.keys(req.query).length)
            throw new HttpError(
                422,
                'VALIDATION_ERROR',
                'Use a valid booking ID without query parameters.',
            );
        return parsed.data.id;
    }
    async function record(req: Request, res: Response, kind: 'COLLECTION' | 'REFUND') {
        const bookingId = id(req);
        const parsed = paymentInput.safeParse(req.body);
        if (!parsed.success)
            throw new HttpError(
                422,
                'VALIDATION_ERROR',
                'Enter a positive whole VND amount, payment method, reason and confirmation.',
                parsed.error.flatten().fieldErrors,
            );
        if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
        res.json({ data: await service.record(bookingId, parsed.data, kind, req.staff.id) });
    }
    return {
        async read(req: Request, res: Response) {
            res.json({ data: await service.read(id(req)) });
        },
        collect(req: Request, res: Response) {
            return record(req, res, 'COLLECTION');
        },
        refund(req: Request, res: Response) {
            return record(req, res, 'REFUND');
        },
    };
}
