import { createStaffCalendarService } from './staff-calendar.service.js';
import { calendarQuerySchema, calendarUpdateSchema } from './staff-calendar.schemas.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../shared/errors/http-error.js';
import {
    staffRoomInputSchema,
    staffRoomParamsSchema,
    staffRoomQuerySchema,
    staffRoomUpdateSchema,
    staffRoomPublicationSchema,
} from './staff-room-types.schemas.js';
import type { createStaffRoomTypesService } from './staff-room-types.service.js';

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
    const parsed = schema.safeParse(input);
    if (!parsed.success)
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Please check the room-type fields.',
            z.flattenError(parsed.error).fieldErrors,
        );
    return parsed.data;
}

function staffId(req: Request): string {
    if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    return req.staff.id;
}

export function createStaffRoomTypesController(
    service: ReturnType<typeof createStaffRoomTypesService>,
    calendar: ReturnType<typeof createStaffCalendarService>,
) {
    return {
        async calendar(req: Request, res: Response): Promise<void> {
            const { id } = validate(staffRoomParamsSchema, req.params);
            res.json({ data: await calendar.read(id, validate(calendarQuerySchema, req.query)) });
        },
        async updateCalendar(req: Request, res: Response): Promise<void> {
            const { id } = validate(staffRoomParamsSchema, req.params);
            res.json({
                data: await calendar.update(
                    id,
                    validate(calendarUpdateSchema, req.body),
                    staffId(req),
                ),
            });
        },
        async list(req: Request, res: Response): Promise<void> {
            const query = validate(staffRoomQuerySchema, req.query);
            res.json(await service.list(query.cursor, query.limit));
        },
        async detail(req: Request, res: Response): Promise<void> {
            const { id } = validate(staffRoomParamsSchema, req.params);
            res.json({ data: await service.detail(id) });
        },
        async create(req: Request, res: Response): Promise<void> {
            const input = validate(staffRoomInputSchema, req.body);
            res.status(201).json({ data: await service.create(input, staffId(req)) });
        },
        async update(req: Request, res: Response): Promise<void> {
            const { id } = validate(staffRoomParamsSchema, req.params);
            const input = validate(staffRoomUpdateSchema, req.body);
            res.json({ data: await service.update(id, input, staffId(req)) });
        },
        async publication(req: Request, res: Response): Promise<void> {
            const { id } = validate(staffRoomParamsSchema, req.params);
            const input = validate(staffRoomPublicationSchema, req.body);
            res.json({ data: await service.update(id, input, staffId(req)) });
        },
    };
}
