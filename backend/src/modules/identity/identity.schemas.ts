import { z } from 'zod';

export const staffEmployeesQuery = z
    .object({
        role: z.enum(['ADMIN', 'RECEPTIONIST']).optional(),
        status: z.enum(['ACTIVE', 'PENDING', 'DISABLED']).optional(),
        cursor: z.uuid().optional(),
    })
    .strict();
export type StaffEmployeesQuery = z.infer<typeof staffEmployeesQuery>;

export const staffDeactivationParams = z.strictObject({
    id: z.uuid().transform((value) => value.toLowerCase()),
});
export const staffDeactivationSchema = z.strictObject({
    currentPassword: z.string().min(1).max(128),
});

export const sessionActionSchema = z.object({}).strict();

export const issueRecoverySchema = z
    .object({
        email: z
            .email()
            .max(254)
            .transform((value) => value.toLowerCase()),
        currentPassword: z.string().min(1).max(128),
    })
    .strict();

const email = z
    .email()
    .max(254)
    .transform((value) => value.toLowerCase());
const emailCode = z.string().regex(/^\d{6}$/);
const newPassword = z.string().min(12).max(128);

export const staffInviteSchema = z.strictObject({
    displayName: z.string().trim().min(1).max(120),
    email,
    role: z.enum(['ADMIN', 'RECEPTIONIST']),
    currentPassword: z.string().min(1).max(128),
});

export const staffActivationSchema = z.strictObject({
    email,
    invitationCode: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-HJ-NP-Z2-9]{8}$/),
    emailCode,
    newPassword,
});

export const recoveryEmailSchema = z.strictObject({ email });
export const verifyRecoveryEmailSchema = z.strictObject({ code: emailCode });
export const redeemRecoverySchema = z.union([
    z.strictObject({ code: z.string().regex(/^sr1_[A-Za-z0-9_-]{43}$/), newPassword }),
    z.strictObject({ email, code: emailCode, newPassword }),
]);

export const changePasswordSchema = z
    .object({
        currentPassword: z.string().min(1).max(128),
        newPassword: z.string().min(12).max(128),
    })
    .strict()
    .refine(({ currentPassword, newPassword }) => currentPassword !== newPassword);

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
