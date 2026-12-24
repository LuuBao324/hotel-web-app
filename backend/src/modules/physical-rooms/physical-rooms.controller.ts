import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../shared/errors/http-error.js';
import {
    physicalRoomHousekeeping,
    physicalRoomInput,
    physicalRoomParams,
    physicalRoomQuery,
    physicalRoomUpdate,
    roomTimelineQuery,
    roomCleaningTaskInput,
    roomCleaningTaskParams,
    roomMaintenanceInput,
    roomMaintenanceParams,
} from './physical-rooms.schemas.js';
import type { createPhysicalRoomsService } from './physical-rooms.service.js';

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
    const parsed = schema.safeParse(input);
    if (!parsed.success)
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Please check the physical-room fields.',
            z.flattenError(parsed.error).fieldErrors,
        );
    return parsed.data;
}
function actor(req: Request) {
    if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    return req.staff.id;
}
export function createPhysicalRoomsController(
    service: ReturnType<typeof createPhysicalRoomsService>,
) {
    return {
        async list(req: Request, res: Response) {
            res.json(await service.list(validate(physicalRoomQuery, req.query)));
        },
        async timeline(req: Request, res: Response) {
            res.json(await service.timeline(validate(roomTimelineQuery, req.query)));
        },
        async detail(req: Request, res: Response) {
            validate(z.object({}).strict(), req.query);
            res.json({ data: await service.detail(validate(physicalRoomParams, req.params).id) });
        },
        async create(req: Request, res: Response) {
            validate(z.object({}).strict(), req.query);
            res.status(201).json({
                data: await service.create(validate(physicalRoomInput, req.body), actor(req)),
            });
        },
        async scheduleMaintenance(req: Request, res: Response) {
            validate(z.strictObject({}), req.query);
            res.status(201).json({
                data: await service.scheduleMaintenance(
                    validate(physicalRoomParams, req.params).id,
                    validate(roomMaintenanceInput, req.body),
                    actor(req),
                ),
            });
        },
        async cancelMaintenance(req: Request, res: Response) {
            validate(z.strictObject({}), req.query);
            validate(z.strictObject({}), req.body);
            const { id, blockId } = validate(roomMaintenanceParams, req.params);
            res.json({ data: await service.cancelMaintenance(id, blockId, actor(req)) });
        },
        async applyCleaningTask(req: Request, res: Response) {
            validate(z.strictObject({}), req.query);
            const { id, taskId } = validate(roomCleaningTaskParams, req.params);
            const input = validate(roomCleaningTaskInput, req.body);
            res.json({ data: await service.applyCleaningTask(id, taskId, input, actor(req)) });
        },
        async updateHousekeeping(req: Request, res: Response) {
            validate(z.strictObject({}), req.query);
            res.json({
                data: await service.updateHousekeeping(
                    validate(physicalRoomParams, req.params).id,
                    validate(physicalRoomHousekeeping, req.body),
                    actor(req),
                ),
            });
        },
        async update(req: Request, res: Response) {
            validate(z.object({}).strict(), req.query);
            res.json({
                data: await service.update(
                    validate(physicalRoomParams, req.params).id,
                    validate(physicalRoomUpdate, req.body),
                    actor(req),
                ),
            });
        },
    };
}
