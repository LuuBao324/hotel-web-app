import type { Request, Response } from 'express';
import { z } from 'zod';
import { ServiceDepartment } from '../../generated/prisma/enums.js';
import { getPropertyDate } from '../../shared/utils/stay-dates.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { staffBookingsQuerySchema } from '../bookings/staff-bookings.schemas.js';
import type { createBookingServicesService } from './booking-services.service.js';

const uuid = z.uuid().transform((value) => value.toLowerCase());
const booking = z.strictObject({ id: uuid });
const worklistQuery = z.strictObject({
    date: z.iso.date().optional(),
    status: z
        .enum(['OPEN', 'ALL', 'REQUESTED', 'SCHEDULED', 'FULFILLED', 'CANCELLED'])
        .default('OPEN'),
    department: z.union([z.enum(ServiceDepartment), z.literal('UNASSIGNED')]).optional(),
    cursor: uuid.optional(),
    reference: staffBookingsQuerySchema.shape.reference,
});
const requestParams = booking.extend({ requestId: uuid });
const newRequest = z.strictObject({
    requestId: uuid,
    serviceId: z.int().positive().max(2147483647),
    quantity: z.int().positive().max(2147483647),
    serviceDate: z.iso.date(),
    expectedUnitPriceVnd: z.int().min(0).max(2147483647),
    expectedUnit: z.enum(['PER_GUEST', 'PER_STAY']),
});
const requestedAction = z.union([
    z.strictObject({ action: z.enum(['SCHEDULE', 'FULFILL', 'CANCEL', 'POST_CHARGE']) }),
    z.strictObject({
        action: z.literal('RESCHEDULE'),
        serviceDate: z.iso.date(),
        expectedScheduleVersion: z.int().positive().max(2147483646),
    }),
    z.strictObject({
        action: z.literal('REVERSE_CHARGE'),
        reason: z.string().trim().min(1).max(300),
    }),
]);
function validate<T>(schema: z.ZodType<T>, raw: unknown): T {
    const parsed = schema.safeParse(raw);
    if (!parsed.success)
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Check the service request details.',
            z.flattenError(parsed.error).fieldErrors,
        );
    return parsed.data;
}
function actor(req: Request) {
    if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    return req.staff.id;
}
export function createBookingServicesController(
    service: ReturnType<typeof createBookingServicesService>,
) {
    return {
        async worklist(req: Request, res: Response) {
            const query = validate(worklistQuery, req.query);
            res.json({
                data: await service.worklist({ ...query, date: query.date ?? getPropertyDate() }),
            });
        },
        async list(req: Request, res: Response) {
            res.json({ data: await service.list(validate(booking, req.params).id) });
        },
        async create(req: Request, res: Response) {
            res.status(201).json({
                data: await service.create(
                    validate(booking, req.params).id,
                    validate(newRequest, req.body),
                    actor(req),
                ),
            });
        },
        async action(req: Request, res: Response) {
            const { id, requestId } = validate(requestParams, req.params);
            res.json({
                data: await service.action(
                    id,
                    requestId,
                    validate(requestedAction, req.body),
                    actor(req),
                ),
            });
        },
    };
}
