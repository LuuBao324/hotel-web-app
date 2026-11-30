import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z
        .string()
        .url()
        .refine(
            (value) => ['postgres:', 'postgresql:'].includes(new URL(value).protocol),
            'DATABASE_URL must use the PostgreSQL protocol.',
        ),
});

export const env = envSchema.parse(process.env);
