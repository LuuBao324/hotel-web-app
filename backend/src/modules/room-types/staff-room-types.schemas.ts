import { z } from 'zod';

const positiveId = z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().positive().max(2147483647));
export const staffRoomParamsSchema = z.object({ id: positiveId }).strict();
export const staffRoomQuerySchema = z
    .object({
        cursor: positiveId.optional(),
        limit: positiveId.pipe(z.number().max(50)).default(20),
    })
    .strict();
export const staffRoomInputSchema = z
    .object({
        slug: z
            .string()
            .min(1)
            .max(100)
            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().min(1).max(2000),
        pricePerNight: z.number().int().min(0).max(2147483647),
        maxGuests: z.number().int().min(1).max(20),
    })
    .strict();
export const staffRoomUpdateSchema = staffRoomInputSchema
    .extend({
        expectedVersion: z.number().int().positive().max(2147483646),
    })
    .strict();
export const staffRoomPublicationSchema = z
    .object({
        isPublished: z.boolean(),
        expectedVersion: z.number().int().positive().max(2147483646),
    })
    .strict();

export type StaffRoomInput = z.infer<typeof staffRoomInputSchema>;
export type StaffRoomUpdate = z.infer<typeof staffRoomUpdateSchema>;
export type StaffRoomPublication = z.infer<typeof staffRoomPublicationSchema>;
