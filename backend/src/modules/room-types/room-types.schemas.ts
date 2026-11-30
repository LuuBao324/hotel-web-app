import { z } from 'zod';
import { guestCountSchema } from '../../shared/schemas/guest-count.js';

export const roomTypeParamsSchema = z.object({
    id: z
        .string()
        .regex(/^[1-9]\d*$/, 'Room ID must be a positive integer.')
        .transform(Number)
        .pipe(z.number().int().min(1).max(2147483647)),
});

export const roomTypeQuerySchema = z.object({
    guests: guestCountSchema,
});
