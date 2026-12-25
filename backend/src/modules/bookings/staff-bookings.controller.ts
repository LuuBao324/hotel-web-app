import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../shared/errors/http-error.js';
import { staffBookingParamsSchema, staffBookingsQuerySchema } from './staff-bookings.schemas.js';
import { staffCancellationSchema } from './staff-bookings.schemas.js';
import { staffOverviewQuerySchema, staffRoomNightsQuerySchema } from './staff-bookings.schemas.js';
import type { createStaffCancellationService } from './staff-cancellation.service.js';
import type { createStaffBookingsService } from './staff-bookings.service.js';
import type { createBookingOperationsService } from './booking-operations.service.js';
import type { createBookingChangesService } from './booking-changes.service.js';
import { bookingOperationSchema, roomOptionsQuery } from './booking-operations.schemas.js';
import { bookingChangeQuoteSchema, bookingChangeSchema } from './booking-changes.schemas.js';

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
    operations: ReturnType<typeof createBookingOperationsService>,
    changes: ReturnType<typeof createBookingChangesService>,
) {
    return {
        async changeQuote(req: Request, res: Response) {
            const params = staffBookingParamsSchema.safeParse(req.params);
            const body = bookingChangeQuoteSchema.safeParse(req.body);
            if (!params.success || !body.success || Object.keys(req.query).length > 0)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Choose valid stay dates from 1 to 30 nights.',
                );
            res.json({ data: await changes.quote(params.data.id, body.data) });
        },
        async changeStay(req: Request, res: Response) {
            const params = staffBookingParamsSchema.safeParse(req.params);
            const body = bookingChangeSchema.safeParse(req.body);
            if (!params.success || !body.success || Object.keys(req.query).length > 0)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Review the new quote, confirm guest acceptance and provide an operation ID, version and reason.',
                );
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            res.json({ data: await changes.apply(params.data.id, body.data, req.staff.id) });
        },
        async roomOptions(req: Request, res: Response) {
            const params = staffBookingParamsSchema.safeParse(req.params);
            const query = roomOptionsQuery.safeParse(req.query);
            if (!params.success || !query.success)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Use a valid booking ID and room cursor.',
                );
            res.json(
                await operations.roomOptions(
                    params.data.id,
                    query.data.cursor,
                    query.data.roomPosition,
                ),
            );
        },
        async applyOperation(req: Request, res: Response) {
            const params = staffBookingParamsSchema.safeParse(req.params);
            const body = bookingOperationSchema.safeParse(req.body);
            if (!params.success || !body.success || Object.keys(req.query).length > 0)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Provide a valid booking action, reviewed version, operation ID and reason.',
                );
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            res.json({ data: await operations.apply(params.data.id, body.data, req.staff.id) });
        },
        async roomNightReport(req: Request, res: Response) {
            const parsed = staffRoomNightsQuerySchema.safeParse(req.query);
            if (!parsed.success)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Choose 1–31 hotel nights. The end date is excluded.',
                );
            res.json({ data: await service.roomNightReport(parsed.data.start, parsed.data.end) });
        },
        async paymentReport(req: Request, res: Response) {
            const parsed = staffRoomNightsQuerySchema.safeParse(req.query);
            if (!parsed.success)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Choose 1–31 hotel days. The end date is excluded.',
                );
            res.json({ data: await service.paymentReport(parsed.data.start, parsed.data.end) });
        },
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
