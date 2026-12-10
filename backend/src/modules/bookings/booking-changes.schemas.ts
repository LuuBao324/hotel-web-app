import { z } from 'zod';
import { stayDatesSchema } from '../../shared/schemas/stay.js';

export const bookingChangeQuoteSchema = stayDatesSchema.strict();
export const bookingChangeSchema = stayDatesSchema
    .safeExtend({
        operationId: z.uuid(),
        expectedVersion: z.int().positive().max(2147483646),
        reviewedQuoteDigest: z.string().regex(/^[0-9a-f]{64}$/),
        guestConfirmed: z.literal(true),
        reason: z
            .string()
            .trim()
            .min(1)
            .max(300)
            .regex(/^[^\p{Cc}\p{Cs}]*$/u),
    })
    .strict();
export const changeReceiptSchema = z.object({
    bookingId: z.uuid(),
    operationId: z.uuid(),
    action: z.literal('CHANGE_STAY'),
    version: z.int().positive(),
    agreementId: z.uuid(),
});
export type BookingChange = z.infer<typeof bookingChangeSchema>;
