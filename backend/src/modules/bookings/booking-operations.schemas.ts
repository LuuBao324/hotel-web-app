import { z } from 'zod';

export const bookingOperationSchema = z
    .object({
        operationId: z.uuid(),
        expectedVersion: z.int().positive().max(2147483646),
        action: z.enum(['ASSIGN_ROOM', 'UNASSIGN_ROOM', 'CHECK_IN', 'CHECK_OUT', 'NO_SHOW']),
        roomPosition: z.int().min(1).max(4).optional(),
        physicalRoomId: z.int().positive().max(2147483647).optional(),
        reason: z
            .string()
            .trim()
            .min(1)
            .max(300)
            .regex(/^[^\p{Cc}\p{Cs}]*$/u),
    })
    .strict()
    .refine(
        (value) =>
            value.action === 'ASSIGN_ROOM'
                ? value.physicalRoomId !== undefined
                : value.physicalRoomId === undefined,
        'Only room assignment accepts a physical room ID.',
    );
export const roomOptionsQuery = z
    .object({
        roomPosition: z
            .string()
            .regex(/^[1-4]$/)
            .transform(Number)
            .optional(),
        cursor: z
            .string()
            .regex(/^[1-9]\d*$/)
            .transform(Number)
            .pipe(z.int().positive().max(2147483647))
            .optional(),
    })
    .strict();
export const operationReceiptSchema = z.object({
    bookingId: z.uuid(),
    operationId: z.uuid(),
    action: z.enum(['ASSIGN_ROOM', 'UNASSIGN_ROOM', 'CHECK_IN', 'CHECK_OUT', 'NO_SHOW']),
    status: z.enum(['CONFIRMED', 'CANCELLED', 'CHECKED_IN', 'CHECKED_OUT', 'NO_SHOW']),
    version: z.int().positive(),
    assignedRoomId: z.int().positive().nullable(),
    roomPosition: z.int().min(1).max(4).optional(),
});
export type BookingOperation = z.infer<typeof bookingOperationSchema>;
