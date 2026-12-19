import { GuestBookingApiError, type GuestAccess } from './guest-booking-api.ts';
import {
    parseOnlineReceipt,
    parseSandboxAttempts,
    type OnlineInput,
    type SandboxAttempt,
} from './payments.ts';
export interface GuestPaymentSummary {
    bookingId: string;
    bookingVersion: number;
    totalVnd: string;
    serviceChargesVnd: string;
    netPaidVnd: string;
    sandboxPaidVnd: string;
    sandboxRemainingVnd: string;
    onlineAvailable: boolean;
    canStart: boolean;
    attempts: SandboxAttempt[];
}
function object(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function amount(value: unknown): value is string {
    return typeof value === 'string' && /^(0|[1-9][0-9]{0,17})$/.test(value);
}
async function request(
    access: GuestAccess,
    suffix: string,
    signal: AbortSignal,
    body?: OnlineInput,
): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(
            `/api/v1/bookings/${encodeURIComponent(access.bookingId)}/${suffix}`,
            {
                method: body ? 'POST' : 'GET',
                signal,
                cache: 'no-store',
                credentials: 'omit',
                headers: {
                    Authorization: `Bearer ${access.accessToken}`,
                    ...(body ? { 'Content-Type': 'application/json' } : {}),
                },
                ...(body ? { body: JSON.stringify(body) } : {}),
            },
        );
    } catch {
        throw new GuestBookingApiError(
            0,
            'RESULT_UNKNOWN',
            'The sandbox request could not be confirmed. Retry the same request.',
        );
    }
    const value: unknown = await response.json();
    if (!response.ok) {
        const code =
            object(value) && typeof value.code === 'string' ? value.code : 'REQUEST_FAILED';
        const messages: Record<string, string> = {
            BOOKING_ACCESS_DENIED: 'Verify your booking access to continue.',
            VNPAY_NOT_CONFIGURED: 'Sandbox payments are not available on this server.',
            PAYMENT_PENDING: 'A sandbox payment is pending. Refresh its status or wait for expiry.',
            BOOKING_CHANGED: 'Your booking changed. Refresh the payment balance.',
            PAYMENT_STATE_INVALID: 'This booking cannot start a payment.',
            PAYMENT_EXCEEDS_BALANCE: 'No remaining sandbox balance is available.',
        };
        throw new GuestBookingApiError(
            response.status,
            code,
            messages[code] ?? 'The sandbox payment could not be started.',
        );
    }
    return value;
}
export const guestPaymentsApi = {
    async summary(access: GuestAccess, signal: AbortSignal): Promise<GuestPaymentSummary> {
        const value = await request(access, 'payments', signal);
        if (!object(value) || !object(value.data)) throw new Error('Invalid payment summary.');
        const row = value.data;
        const charges = row.serviceChargesVnd === undefined ? '0' : row.serviceChargesVnd;
        if (
            row.bookingId !== access.bookingId ||
            typeof row.bookingVersion !== 'number' ||
            !Number.isSafeInteger(row.bookingVersion) ||
            row.bookingVersion < 1 ||
            row.currency !== 'VND' ||
            !amount(row.totalVnd) ||
            !amount(charges) ||
            !amount(row.netPaidVnd) ||
            !amount(row.sandboxPaidVnd) ||
            !amount(row.sandboxRemainingVnd) ||
            typeof row.onlineAvailable !== 'boolean' ||
            typeof row.canStart !== 'boolean'
        )
            throw new Error('Invalid payment summary.');
        const attempts = parseSandboxAttempts(row.attempts);
        const paid = attempts.reduce(
            (sum, attempt) =>
                sum + (attempt.status === 'SUCCEEDED' ? BigInt(attempt.amountVnd) : 0n),
            0n,
        );
        const remaining = BigInt(row.totalVnd) - BigInt(row.netPaidVnd) - paid;
        if (
            BigInt(charges) > BigInt(row.totalVnd) ||
            paid.toString() !== row.sandboxPaidVnd ||
            (remaining > 0n ? remaining : 0n).toString() !== row.sandboxRemainingVnd
        )
            throw new Error('Invalid payment balance.');
        return {
            bookingId: access.bookingId,
            bookingVersion: row.bookingVersion,
            totalVnd: row.totalVnd,
            serviceChargesVnd: charges,
            netPaidVnd: row.netPaidVnd,
            sandboxPaidVnd: row.sandboxPaidVnd,
            sandboxRemainingVnd: row.sandboxRemainingVnd,
            onlineAvailable: row.onlineAvailable,
            canStart: row.canStart,
            attempts,
        };
    },
    async start(access: GuestAccess, signal: AbortSignal, input: OnlineInput) {
        return parseOnlineReceipt(await request(access, 'payment-attempts', signal, input));
    },
};
