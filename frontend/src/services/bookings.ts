import type { StayQuery } from '../types/availability';
import { readPaymentResult, type PaymentResult } from './payment-result-channel.ts';

export interface BookingPolicy {
    version: string;
    terms: string;
    cancellationDeadlineAt: string;
}

export interface BookingDetails extends StayQuery {
    paymentChoice?: 'HOTEL' | 'ONLINE_SANDBOX';
    guest: { name: string; email: string; phone: string };
    reviewedTotalVnd: string;
    reviewedPolicyVersion: string;
}

export type BookingInput = BookingDetails &
    (
        | { roomTypeId: number; rooms?: never }
        | {
              rooms: { roomTypeId: number; quantity: number; guests?: number; children?: number }[];
              roomTypeId?: never;
          }
    );

export interface BookingReceipt {
    bookingId: string;
    reference: string;
    status: 'CONFIRMED';
    totalVnd: string;
    currency: 'VND';
}

export type CheckoutReceipt = Omit<BookingReceipt, 'status'> & {
    status: 'PENDING_PAYMENT';
    attemptId: string;
    paymentUrl: string;
    expiresAt: string;
};

export function isCheckoutReceipt(value: unknown): value is CheckoutReceipt {
    if (
        !isRecord(value) ||
        value.status !== 'PENDING_PAYMENT' ||
        !isReceipt({ ...value, status: 'CONFIRMED' }) ||
        typeof value.attemptId !== 'string' ||
        typeof value.expiresAt !== 'string' ||
        !Number.isFinite(Date.parse(value.expiresAt)) ||
        typeof value.paymentUrl !== 'string'
    )
        return false;
    return isVnpayPaymentUrl(value.paymentUrl);
}

export function isVnpayPaymentUrl(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    try {
        const url = new URL(value);
        return (
            url.origin === 'https://sandbox.vnpayment.vn' &&
            url.pathname === '/paymentv2/vpcpay.html' &&
            !url.username &&
            !url.password
        );
    } catch {
        return false;
    }
}

export async function fetchCheckoutStatus(attemptId: string): Promise<PaymentResult | null> {
    const response = await fetch(
        `/api/v1/payments/vnpay/checkouts/${encodeURIComponent(attemptId)}`,
        {
            cache: 'no-store',
            signal: AbortSignal.timeout(8000),
        },
    );
    const body: unknown = await response.json();
    return response.ok && isRecord(body) ? readPaymentResult(body.data) : null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

export function isPolicy(value: unknown): value is BookingPolicy {
    return (
        isRecord(value) &&
        typeof value.version === 'string' &&
        value.version.length > 0 &&
        typeof value.terms === 'string' &&
        value.terms.length > 0 &&
        typeof value.cancellationDeadlineAt === 'string' &&
        Number.isFinite(Date.parse(value.cancellationDeadlineAt))
    );
}

export function isReceipt(value: unknown): value is BookingReceipt {
    return (
        isRecord(value) &&
        typeof value.bookingId === 'string' &&
        typeof value.reference === 'string' &&
        value.reference.length > 0 &&
        value.status === 'CONFIRMED' &&
        value.currency === 'VND' &&
        typeof value.totalVnd === 'string' &&
        /^(0|[1-9]\d{0,13})$/.test(value.totalVnd)
    );
}

export class BookingRequestError extends Error {
    readonly code: string;
    readonly definitive: boolean;
    constructor(code: string, message: string, definitive: boolean) {
        super(message);
        this.code = code;
        this.definitive = definitive;
    }
}

export async function fetchBookingPolicy(
    checkIn: string,
    signal: AbortSignal,
): Promise<BookingPolicy> {
    const response = await fetch(`/api/v1/bookings/policy?${new URLSearchParams({ checkIn })}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        cache: 'no-store',
    });
    const body: unknown = await response.json();
    if (!response.ok || !isRecord(body) || !isPolicy(body.data)) {
        throw new Error('We could not load the booking terms. Please try again.');
    }
    return body.data;
}

const messages: Record<string, string> = {
    GUEST_LOGIN_REQUIRED: 'Your session ended. Reload and sign in to check this reservation.',
    PAYMENT_UNAVAILABLE: 'Online checkout is unavailable. Choose pay at the hotel.',
    ROOM_UNAVAILABLE:
        'This room is no longer available for the full stay. Please choose another room or date.',
    PRICE_CHANGED: 'The price has changed. Review the updated price and accept the terms again.',
    POLICY_CHANGED: 'The booking terms have changed. Please review and accept them again.',
    STAY_EXPIRED: 'Your arrival date has passed. Please choose new dates.',
    VALIDATION_ERROR: 'Please check your contact details and stay dates.',
    IDEMPOTENCY_CONFLICT:
        'This request could not be matched safely. Please do not submit a new booking.',
};

export async function submitBooking(
    input: BookingInput,
    key: string,
): Promise<BookingReceipt | CheckoutReceipt> {
    try {
        const response = await fetch('/api/v1/bookings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
            body: JSON.stringify(input),
            signal: AbortSignal.timeout(60000),
            cache: 'no-store',
        });
        const body: unknown = await response.json();
        if (response.ok && isRecord(body) && (isReceipt(body.data) || isCheckoutReceipt(body.data)))
            return body.data;
        if (!response.ok && isRecord(body) && typeof body.code === 'string') {
            const definitive =
                response.status >= 400 &&
                response.status < 500 &&
                body.code !== 'IDEMPOTENCY_CONFLICT' &&
                body.code !== 'GUEST_LOGIN_REQUIRED';
            throw new BookingRequestError(
                body.code,
                messages[body.code] ?? 'We could not confirm this request. Please try again.',
                definitive,
            );
        }
    } catch (error: unknown) {
        if (error instanceof BookingRequestError) throw error;
    }
    throw new BookingRequestError(
        'RESULT_UNKNOWN',
        'We have not received confirmation. Your booking may have been saved. Retry this same request to check safely.',
        false,
    );
}
