import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../shared/errors/http-error.js';
import { staffBookingParamsSchema, staffBookingsQuerySchema } from './staff-bookings.schemas.js';
import { staffCancellationSchema } from './staff-bookings.schemas.js';
import { staffOverviewQuerySchema } from './staff-bookings.schemas.js';
import type { createStaffCancellationService } from './staff-cancellation.service.js';
import type { createStaffBookingsService } from './staff-bookings.service.js';

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
    const result = schema.safeParse(input);
    if (!result.success)
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Use valid filters with an arrival range of 1–93 days and an exclusive end.',
            z.flattenError(result.error).fieldErrors,
        );
    return result.data;
}
export function createStaffBookingsController(
    service: ReturnType<typeof createStaffBookingsService>,
    cancellation: ReturnType<typeof createStaffCancellationService>,
) {
    return {
        async overview(req: Request, res: Response): Promise<void> {
            const parsed = staffOverviewQuerySchema.safeParse(req.query);
            if (!parsed.success)
                throw new HttpError(422, 'VALIDATION_ERROR', 'Choose a valid hotel date.');
            res.json({ data: await service.overview(parsed.data.date) });
        },
        async cancellationPreview(req: Request, res: Response): Promise<void> {
            const { id } = validate(staffBookingParamsSchema, req.params);
            res.json({ data: await cancellation.preview(id) });
        },
        async cancel(req: Request, res: Response): Promise<void> {
            const { id } = validate(staffBookingParamsSchema, req.params);
            const parsed = staffCancellationSchema.safeParse(req.body);
            if (!parsed.success)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Provide a cancellation reason from 1 to 500 characters.',
                    z.flattenError(parsed.error).fieldErrors,
                );
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            res.json({ data: await cancellation.cancel(id, parsed.data.reason, req.staff.id) });
        },
        async list(req: Request, res: Response): Promise<void> {
            res.json(await service.list(validate(staffBookingsQuerySchema, req.query)));
        },
        async detail(req: Request, res: Response): Promise<void> {
            const { id } = validate(staffBookingParamsSchema, req.params);
            res.json({ data: await service.detail(id) });
        },
    };
}
