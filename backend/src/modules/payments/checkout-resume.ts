import type { PaymentAttempt } from '../../generated/prisma/client.js';

export function checkoutResumeState(
    holdExpiresAt: Date | null,
    attempt: Pick<PaymentAttempt, 'status' | 'requiresReview' | 'expiresAt'> | undefined,
    now: Date,
    enabled: boolean,
) {
    if (attempt?.requiresReview || attempt?.status === 'SUCCEEDED')
        return { state: 'REVIEW' as const };
    if (attempt?.status === 'FAILED') return { state: 'FAILED' as const };
    if (
        attempt?.status === 'EXPIRED' ||
        (holdExpiresAt && holdExpiresAt <= now) ||
        (attempt && attempt.expiresAt <= now)
    )
        return { state: 'EXPIRED' as const };
    if (!enabled || !holdExpiresAt || !attempt) return { state: 'UNAVAILABLE' as const };
    const expiresAt = Math.min(holdExpiresAt.getTime(), attempt.expiresAt.getTime());
    return {
        state: 'READY' as const,
        expiresAt: new Date(expiresAt).toISOString(),
        expiresInMs: expiresAt - now.getTime(),
    };
}
