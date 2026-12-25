import { StaffBookingApiError } from './staff-bookings.ts';
import { isAgreementSnapshot } from './booking-agreements.ts';

export interface BookingChangeRequest {
    operationId: string;
    expectedVersion: number;
    checkIn: string;
    checkOut: string;
    reviewedQuoteDigest: string;
    guestConfirmed: true;
    reason: string;
}
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function invalid(): never {
    throw new StaffBookingApiError(
        0,
        'RESULT_UNKNOWN',
        'The result could not be confirmed. Reload the booking or retry the exact same change.',
    );
}
async function request(token: string, id: string, path: string, body: unknown): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1/staff/bookings/${encodeURIComponent(id)}/${path}`, {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(20000),
        });
    } catch {
        invalid();
    }
    let result: unknown;
    try {
        result = await response.json();
    } catch {
        if (response.status === 401)
            throw new StaffBookingApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
        invalid();
    }
    if (!response.ok) {
        if (response.status >= 500) invalid();
        const code =
            record(result) && typeof result.code === 'string' ? result.code : 'REQUEST_FAILED';
        const messages: Record<string, string> = {
            BOOKING_CHANGED: 'This booking changed. Reload its details and request a new quote.',
            QUOTE_CHANGED: 'Rates or policy changed. Request and review a new quote.',
            ROOM_UNAVAILABLE:
                'The new stay is unavailable for at least one night. No dates were changed.',
            CHANGE_DEADLINE_PASSED: 'The accepted flexible-change deadline has passed.',
            INVALID_BOOKING_STATE:
                'This reservation is no longer eligible for a date change or extension.',
            INVALID_EXTENSION_DATES:
                'Choose a later departure while the current stay is still active.',
            EXTENSION_ROOMS_NOT_IN_HOUSE:
                'Every room must be checked in and assigned before extending.',
            PHYSICAL_ROOM_UNAVAILABLE: 'An assigned room is booked during the requested extension.',
            ROOM_UNDER_MAINTENANCE:
                'An assigned room has maintenance during the requested extension.',
            BOOKING_ALLOCATION_CONFLICT:
                'The current nightly allocation needs review. No dates were changed.',
            STAY_DATE_INVALID: 'Choose a new arrival on or after the current hotel day.',
            STAY_UNCHANGED: 'Choose different arrival or departure dates.',
            VALIDATION_ERROR:
                'Choose a stay of 1–30 nights and confirm the reviewed quote and guest acceptance.',
            IDEMPOTENCY_CONFLICT:
                'This operation key belongs to another request. Reload the booking.',
            FORBIDDEN: 'Your staff account cannot change this booking.',
        };
        throw new StaffBookingApiError(
            response.status,
            code,
            response.status === 401
                ? 'Sign in to continue.'
                : (messages[code] ?? 'The change could not be completed. Reload the booking.'),
        );
    }
    return result;
}
export const bookingChangesApi = {
    async quote(token: string, id: string, checkIn: string, checkOut: string) {
        const result = await request(token, id, 'change-quote', { checkIn, checkOut });
        if (!record(result) || !record(result.data)) invalid();
        const value = result.data;
        if (
            value.bookingId !== id ||
            typeof value.expectedVersion !== 'number' ||
            !Number.isSafeInteger(value.expectedVersion) ||
            value.expectedVersion < 1 ||
            typeof value.quoteDigest !== 'string' ||
            !/^[0-9a-f]{64}$/.test(value.quoteDigest) ||
            !isAgreementSnapshot(value.snapshot) ||
            value.snapshot.checkIn !== checkIn ||
            value.snapshot.checkOut !== checkOut
        )
            invalid();
        return {
            expectedVersion: value.expectedVersion,
            quoteDigest: value.quoteDigest,
            snapshot: value.snapshot,
        };
    },
    async apply(token: string, id: string, body: BookingChangeRequest) {
        const result = await request(token, id, 'stay-change', body);
        if (
            !record(result) ||
            !record(result.data) ||
            result.data.bookingId !== id ||
            result.data.operationId !== body.operationId ||
            result.data.action !== 'CHANGE_STAY' ||
            result.data.version !== body.expectedVersion + 1 ||
            typeof result.data.agreementId !== 'string' ||
            !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(result.data.agreementId)
        )
            invalid();
        return { version: result.data.version };
    },
};
