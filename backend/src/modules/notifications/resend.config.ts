import { z } from 'zod';

const resendConfigSchema = z.object({
    RESEND_API_KEY: z.string().trim().min(10).max(500),
    RESEND_FROM_EMAIL: z.email().default('onboarding@resend.dev'),
});
export function readResendConfig(input: Record<string, string | undefined>) {
    const result = resendConfigSchema.safeParse(input);
    if (!result.success)
        throw new Error(
            'Set RESEND_API_KEY and a valid RESEND_FROM_EMAIL in the backend environment.',
        );
    return { apiKey: result.data.RESEND_API_KEY, fromEmail: result.data.RESEND_FROM_EMAIL };
}
