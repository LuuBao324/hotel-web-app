import { z } from 'zod';
import { stayDatesSchema } from '../../shared/schemas/stay.js';

export const bookingInputSchema = stayDatesSchema
    .safeExtend({
        paymentChoice: z.enum(['HOTEL', 'ONLINE_SANDBOX']).optional(),
        guests: z.number().int().min(1).max(20),
        roomTypeId: z.number().int().positive().max(2147483647),
        guest: z
            .object({
                name: z.string().trim().min(1).max(120),
                email: z
                    .email()
                    .max(254)
                    .transform((value) => value.toLowerCase()),
                phone: z.string().trim().min(1).max(32),
            })
            .strict(),
        reviewedTotalVnd: z.string().regex(/^(0|[1-9]\d{0,13})$/),
        reviewedPolicyVersion: z.string().trim().min(1).max(100),
    })
    .strict();

export const idempotencyKeySchema = z.uuid().transform((value) => value.toLowerCase());

export type BookingInput = z.infer<typeof bookingInputSchema>;
