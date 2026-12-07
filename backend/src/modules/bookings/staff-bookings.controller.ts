import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../shared/errors/http-error.js';
import { staffBookingParamsSchema, staffBookingsQuerySchema } from './staff-bookings.schemas.js';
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
) {
    return {
        async list(req: Request, res: Response): Promise<void> {
            res.json(await service.list(validate(staffBookingsQuerySchema, req.query)));
        },
        async detail(req: Request, res: Response): Promise<void> {
            const { id } = validate(staffBookingParamsSchema, req.params);
            res.json({ data: await service.detail(id) });
        },
    };
}
