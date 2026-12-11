import { z } from 'zod';

export const paymentParams = z.object({ id: z.uuid() }).strict();
export const paymentInput = z
    .object({
        operationId: z.uuid(),
        expectedVersion: z.number().int().positive().max(2147483647),
        amountVnd: z.string().regex(/^[1-9][0-9]{0,17}$/),
        method: z.enum(['CASH', 'BANK_TRANSFER']),
        externalReference: z.string().trim().min(1).max(100).optional(),
        note: z.string().trim().min(1).max(300),
        acknowledged: z.literal(true),
    })
    .strict()
    .refine((value) => value.method !== 'BANK_TRANSFER' || Boolean(value.externalReference), {
        message: 'A transfer reference is required.',
        path: ['externalReference'],
    });
export type PaymentInput = z.infer<typeof paymentInput>;
export const paymentReceipt = z.object({
    bookingId: z.uuid(),
    entryId: z.uuid(),
    operationId: z.uuid(),
    kind: z.enum(['COLLECTION', 'REFUND']),
    amountVnd: z.string().regex(/^[1-9][0-9]{0,17}$/),
    bookingVersion: z.number().int().positive(),
});
