import type { SandboxAttempt } from './payments.ts';

export type PaymentResult = Pick<SandboxAttempt, 'status' | 'requiresReview'>;

export function paymentResultChannel(attemptId: string): BroadcastChannel | undefined {
    if (
        typeof BroadcastChannel !== 'function' ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(attemptId)
    )
        return undefined;
    return new BroadcastChannel(`serein-sandbox-result:${attemptId}`);
}

export function readPaymentResult(value: unknown): PaymentResult | null {
    if (typeof value !== 'object' || value === null || !('status' in value)) return null;
    const { status } = value;
    if (
        status !== 'PENDING' &&
        status !== 'SUCCEEDED' &&
        status !== 'FAILED' &&
        status !== 'EXPIRED'
    )
        return null;
    if (!('requiresReview' in value) || typeof value.requiresReview !== 'boolean') return null;
    return { status, requiresReview: value.requiresReview };
}

export function servePaymentResult(
    attemptId: string,
    readAttempt: () => Promise<PaymentResult | undefined>,
): (() => void) | undefined {
    const channel = paymentResultChannel(attemptId);
    if (!channel) return;
    let active = true;
    channel.onmessage = async (event: MessageEvent<unknown>) => {
        if (event.data !== 'read-status') return;
        const result = await readAttempt();
        if (active && result)
            channel.postMessage({ status: result.status, requiresReview: result.requiresReview });
    };
    return () => {
        active = false;
        channel.close();
    };
}
