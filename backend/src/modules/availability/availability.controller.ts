import type { Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { createAvailabilityCache } from './availability.cache.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { availabilityQuerySchema } from './availability.schemas.js';
import { searchAvailability } from './availability.service.js';

export const availabilityCache = createAvailabilityCache(env.AVAILABILITY_REDIS_URL);

export async function listAvailableRooms(req: Request, res: Response): Promise<void> {
    const query = availabilityQuerySchema.safeParse(req.query);
    if (!query.success) {
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Please check your stay dates and guest count.',
            z.flattenError(query.error).fieldErrors,
        );
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(await availabilityCache.search(query.data, searchAvailability));
}
