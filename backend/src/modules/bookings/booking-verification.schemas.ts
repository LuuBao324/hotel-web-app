import { z } from 'zod';

export const verificationRequestSchema = z
    .object({
        reference: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^H-[0-9A-F]{24}$/),
        email: z
            .email()
            .max(254)
            .transform((value) => value.toLowerCase()),
    })
    .strict();

export const verificationExchangeSchema = z
    .object({ token: z.string().regex(/^bv1_[A-Za-z0-9_-]{43}$/) })
    .strict();
