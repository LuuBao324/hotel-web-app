import { z } from 'zod';
const chatText = (maximum: number) =>
    z
        .string()
        .trim()
        .min(1)
        .max(maximum)
        .refine(
            (value) =>
                !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value) &&
                !/\p{Surrogate}/u.test(value),
            'Use well-formed plain text without control characters.',
        );
export const conversationParams = z.object({ id: z.uuid() }).strict();
export const conversationCreate = z.object({ displayName: chatText(80) }).strict();
export const conversationMessage = z
    .object({ clientMessageId: z.uuid(), content: chatText(2000) })
    .strict();
export const conversationRead = z
    .object({
        after: z
            .string()
            .regex(/^\d{1,3}$/)
            .transform(Number)
            .pipe(z.number().int().min(0).max(200))
            .default(0),
    })
    .strict();
export const conversationList = z
    .object({
        status: z.enum(['OPEN', 'CLOSED']).default('OPEN'),
        cursor: z
            .string()
            .length(61)
            .refine((value) => value[24] === '|')
            .transform((value) => ({ at: value.slice(0, 24), id: value.slice(25) }))
            .pipe(z.object({ at: z.iso.datetime(), id: z.uuid() }))
            .optional(),
    })
    .strict();
