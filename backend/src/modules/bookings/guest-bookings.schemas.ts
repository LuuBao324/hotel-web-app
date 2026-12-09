import { z } from 'zod';

export const guestBookingParamsSchema = z.object({ id: z.uuid() }).strict();
export const guestBookingQuerySchema = z.object({}).strict();
