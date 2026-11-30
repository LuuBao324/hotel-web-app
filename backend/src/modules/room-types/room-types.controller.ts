import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../shared/errors/http-error.js';
import { roomTypeParamsSchema, roomTypeQuerySchema } from './room-types.schemas.js';
import { getRoomType, getRoomTypes } from './room-types.service.js';

export async function listRoomTypes(req: Request, res: Response): Promise<void> {
    const query = roomTypeQuerySchema.safeParse(req.query);

    if (!query.success) {
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Please provide a guest count from 1 to 20.',
            z.flattenError(query.error).fieldErrors,
        );
    }

    const roomTypes = await getRoomTypes(query.data.guests);

    res.status(200).json({
        data: roomTypes,
    });
}

export async function showRoomType(req: Request, res: Response): Promise<void> {
    const params = roomTypeParamsSchema.safeParse(req.params);

    if (!params.success) {
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Please provide a valid room ID.',
            z.flattenError(params.error).fieldErrors,
        );
    }

    const room = await getRoomType(params.data.id);

    if (!room) {
        throw new HttpError(404, 'ROOM_NOT_FOUND', 'The requested room could not be found.');
    }

    res.status(200).json({ data: room });
}
