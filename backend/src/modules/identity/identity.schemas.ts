import { z } from 'zod';

export const sessionActionSchema = z.object({}).strict();

export const loginSchema = z
    .object({
        email: z
            .email()
            .max(254)
            .transform((value) => value.toLowerCase()),
        password: z.string().min(1).max(128),
    })
    .strict();

export const provisionStaffSchema = z
    .object({
        email: z
            .email()
            .max(254)
            .transform((value) => value.toLowerCase()),
        password: z.string().min(12).max(128),
        role: z.enum(['ADMIN', 'RECEPTIONIST']),
    })
    .strict();
