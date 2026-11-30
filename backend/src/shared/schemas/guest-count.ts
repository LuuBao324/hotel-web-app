import { z } from 'zod';

export const guestCountSchema = z
    .string()
    .regex(/^[1-9]\d?$/, 'Guests must be an integer from 1 to 20.')
    .transform(Number)
    .pipe(z.number().int().min(1).max(20))
    .default(1);
