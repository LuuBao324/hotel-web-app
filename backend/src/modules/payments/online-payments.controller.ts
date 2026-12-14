import type { Request, Response } from 'express';
import { HttpError } from '../../shared/errors/http-error.js';
import { guestBookingCredentials } from '../bookings/guest-bookings.controller.js';
import { paymentParams } from './payments.schemas.js';
import { onlinePaymentInput, type createOnlinePaymentsService } from './online-payments.service.js';

export function createOnlinePaymentsController(
    service: ReturnType<typeof createOnlinePaymentsService>,
) {
    function input(req: Request) {
        const parsed = onlinePaymentInput.safeParse(req.body);
        if (!parsed.success || Object.keys(req.query).length)
            throw new HttpError(
                422,
                'VALIDATION_ERROR',
                'Confirm the sandbox payment using the current booking version and a request UUID.',
            );
        return parsed.data;
    }
    return {
        async staffCreate(req: Request, res: Response) {
            const params = paymentParams.safeParse(req.params);
            if (!params.success)
                throw new HttpError(422, 'VALIDATION_ERROR', 'Use a valid booking ID.');
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            res.json({
                data: await service.create(
                    params.data.id,
                    input(req),
                    { kind: 'STAFF', staffId: req.staff.id },
                    req.ip ?? '127.0.0.1',
                ),
            });
        },
        async guestCreate(req: Request, res: Response) {
            const { id, token } = guestBookingCredentials(req);
            res.json({
                data: await service.create(
                    id,
                    input(req),
                    { kind: 'GUEST', token },
                    req.ip ?? '127.0.0.1',
                ),
            });
        },
        async guestRead(req: Request, res: Response) {
            const { id, token } = guestBookingCredentials(req);
            res.json({ data: await service.guestSummary(id, token) });
        },
        async checkoutStatus(req: Request, res: Response) {
            const params = paymentParams.safeParse(req.params);
            if (!params.success)
                throw new HttpError(422, 'VALIDATION_ERROR', 'Use a valid checkout attempt ID.');
            res.json({ data: await service.checkoutStatus(params.data.id) });
        },
        async ipn(req: Request, res: Response) {
            res.json(await service.ipn(req.query));
        },
    };
}
