import { z } from 'zod';
import { NotificationFailure } from './notification-errors.js';

export interface ResendPayload {
    from: string;
    to: string[];
    subject: string;
    text: string;
    html?: string;
}

export async function sendResendEmail(
    apiKey: string,
    payload: ResendPayload,
    idempotencyKey: string,
    fetcher: typeof fetch = fetch,
): Promise<string> {
    let response: Response;
    try {
        response = await fetcher('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'Idempotency-Key': idempotencyKey,
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(20000),
            redirect: 'error',
        });
    } catch {
        throw new NotificationFailure('RESEND_UNAVAILABLE');
    }
    if (!response.ok) {
        // Never log or persist provider response bodies, recipient addresses or credentials.
        let retryable = response.status === 429 || response.status >= 500;
        if (response.status === 409) {
            try {
                const concurrent = z
                    .object({ name: z.literal('concurrent_idempotent_requests') })
                    .safeParse(await response.json());
                retryable = concurrent.success;
            } catch {
                retryable = false;
            }
        }
        throw new NotificationFailure(
            retryable ? 'RESEND_UNAVAILABLE' : 'RESEND_REJECTED',
            retryable,
        );
    }
    let result: unknown;
    try {
        result = await response.json();
    } catch {
        throw new NotificationFailure('RESEND_UNAVAILABLE');
    }
    const receipt = z.object({ id: z.uuid() }).safeParse(result);
    if (!receipt.success) throw new NotificationFailure('RESEND_UNAVAILABLE');
    return receipt.data.id;
}
