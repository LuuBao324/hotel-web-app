import { isRecord } from './bookings.ts';
import { serviceStatuses } from './booking-services.ts';
import { isBookingStatus, type BookingStatus } from './booking-status.ts';

interface GuestService {
    id: string;
    name: string;
    date: string;
    quantity: number;
    status: (typeof serviceStatuses)[number];
    amountVnd: string;
    chargeStatus: 'NOT_POSTED' | 'POSTED' | 'REVERSED';
}

export interface GuestBooking {
    id: string;
    reference: string;
    status: BookingStatus;
    checkIn: string;
    checkOut: string;
    guests: number;
    guest: { name: string; email: string; phone: string };
    room: { name: string };
    nightlyRates: { date: string; priceVnd: string }[];
    services?: GuestService[];
    roomSubtotalVnd: string;
    totalVnd: string;
    currency: 'VND';
    policy: { version: string; terms: string };
    cancellationDeadlineAt: string;
    createdAt: string;
    cancelledAt: string | null;
}
export interface GuestAccess {
    bookingId: string;
    accessToken: string;
    expiresAt: string;
}
export interface GuestPreview {
    bookingId: string;
    reference: string;
    status: GuestBooking['status'];
    canCancel: boolean;
    unavailableReason: 'ALREADY_CANCELLED' | 'DEADLINE_PASSED' | 'NOT_CONFIRMED' | null;
    deadlineAt: string;
    evaluatedAt: string;
    nightsToRelease: number;
}
export interface GuestCancellation {
    bookingId: string;
    reference: string;
    status: 'CANCELLED';
    cancelledAt: string;
}
export interface GuestBookingTransport {
    request(reference: string, email: string, signal: AbortSignal): Promise<void>;
    exchange(token: string, signal: AbortSignal): Promise<GuestAccess>;
    detail(access: GuestAccess, signal: AbortSignal): Promise<GuestBooking>;
    preview(access: GuestAccess, signal: AbortSignal): Promise<GuestPreview>;
    cancel(access: GuestAccess, signal: AbortSignal): Promise<GuestCancellation>;
}
export class GuestBookingApiError extends Error {
    readonly status: number;
    readonly code: string;
    constructor(status: number, code: string, message: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}
const uuid = (value: unknown): value is string =>
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const money = (value: unknown): value is string =>
    typeof value === 'string' && /^(0|[1-9]\d{0,13})$/.test(value);
const timestamp = (value: unknown): value is string =>
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value));
const calendarDate = (value: unknown): value is string =>
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
const reference = (value: unknown): value is string =>
    typeof value === 'string' && /^H-[0-9A-F]{24}$/.test(value);
function invalid(): never {
    throw new GuestBookingApiError(
        0,
        'INVALID_RESPONSE',
        'We could not read the booking response. Please check your booking again.',
    );
}
function service(value: unknown): value is GuestService {
    return (
        isRecord(value) &&
        uuid(value.id) &&
        typeof value.name === 'string' &&
        calendarDate(value.date) &&
        typeof value.quantity === 'number' &&
        Number.isSafeInteger(value.quantity) &&
        value.quantity > 0 &&
        serviceStatuses.some((status) => value.status === status) &&
        money(value.amountVnd) &&
        (value.chargeStatus === 'NOT_POSTED' ||
            value.chargeStatus === 'POSTED' ||
            value.chargeStatus === 'REVERSED')
    );
}
function booking(value: unknown): value is GuestBooking {
    if (!(
        isRecord(value) &&
        uuid(value.id) &&
        reference(value.reference) &&
        isBookingStatus(value.status) &&
        calendarDate(value.checkIn) &&
        calendarDate(value.checkOut) &&
        value.checkOut > value.checkIn &&
        Number.isInteger(value.guests) &&
        typeof value.guests === 'number' &&
        value.guests > 0 &&
        value.guests <= 20 &&
        isRecord(value.guest) &&
        typeof value.guest.name === 'string' &&
        typeof value.guest.email === 'string' &&
        typeof value.guest.phone === 'string' &&
        isRecord(value.room) &&
        typeof value.room.name === 'string' &&
        (value.services === undefined ||
            (Array.isArray(value.services) && value.services.every(service))) &&
        money(value.totalVnd) &&
        money(value.roomSubtotalVnd) &&
        value.totalVnd === value.roomSubtotalVnd &&
        value.currency === 'VND' &&
        isRecord(value.policy) &&
        typeof value.policy.version === 'string' &&
        typeof value.policy.terms === 'string' &&
        timestamp(value.cancellationDeadlineAt) &&
        timestamp(value.createdAt) &&
        (value.status === 'CANCELLED'
            ? timestamp(value.cancelledAt)
            : value.cancelledAt === null) &&
        Array.isArray(value.nightlyRates) &&
        value.nightlyRates.length > 0 &&
        value.nightlyRates.length <= 30
    ))
        return false;
    const expected = (Date.parse(value.checkOut) - Date.parse(value.checkIn)) / 86400000;
    if (expected !== value.nightlyRates.length) return false;
    let total = 0n;
    for (const [index, night] of value.nightlyRates.entries()) {
        if (
            !isRecord(night) ||
            !calendarDate(night.date) ||
            !money(night.priceVnd) ||
            Date.parse(night.date) !== Date.parse(value.checkIn) + index * 86400000
        )
            return false;
        total += BigInt(night.priceVnd);
    }
    return total === BigInt(value.totalVnd);
}

async function request(
    path: string,
    signal: AbortSignal,
    body?: unknown,
    token?: string,
): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1/bookings${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            credentials: 'omit',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
            headers: {
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
        });
    } catch {
        throw new GuestBookingApiError(
            0,
            'NETWORK_ERROR',
            'We could not reach the booking service. Please try again.',
        );
    }
    let result: unknown;
    try {
        result = await response.json();
    } catch {
        if (response.status === 401)
            throw new GuestBookingApiError(
                401,
                'BOOKING_ACCESS_DENIED',
                'Your private access has ended. Request a new verification link.',
            );
        return invalid();
    }
    if (!response.ok) {
        const code =
            isRecord(result) && typeof result.code === 'string'
                ? result.code
                : 'SERVICE_UNAVAILABLE';
        const messages: Record<number, string> = {
            401: 'Your private access has ended. Request a new verification link.',
            403: 'Open the configured hotel website to manage your stay.',
            404: 'Online booking management is not available on this demo yet.',
            422: 'Please check your booking reference and email.',
            429: 'Too many attempts. Wait 15 minutes before trying again.',
            503: 'This booking is busy. Check its status before trying again.',
        };
        throw new GuestBookingApiError(
            response.status,
            code,
            code === 'CANCELLATION_DEADLINE_PASSED'
                ? 'The accepted cancellation deadline has passed. Your booking has not been cancelled by this request.'
                : (messages[response.status] ??
                      'The booking service is unavailable. Please check your booking again.'),
        );
    }
    if (!isRecord(result) || !('data' in result)) return invalid();
    return result.data;
}

export async function guestManagementAvailability(signal: AbortSignal): Promise<boolean> {
    const data = await request('/access/status', signal);
    if (!isRecord(data) || typeof data.enabled !== 'boolean') return invalid();
    return data.enabled;
}
export const guestBookingApi: GuestBookingTransport = {
    async request(reference, email, signal) {
        const data = await request('/access/verification-requests', signal, { reference, email });
        if (!isRecord(data) || typeof data.message !== 'string') return invalid();
    },
    async exchange(token, signal) {
        const data = await request('/access/verification-exchanges', signal, { token });
        if (
            !isRecord(data) ||
            !uuid(data.bookingId) ||
            data.tokenType !== 'Bearer' ||
            typeof data.accessToken !== 'string' ||
            !/^bm1_[A-Za-z0-9_-]{43}$/.test(data.accessToken) ||
            !timestamp(data.expiresAt)
        )
            return invalid();
        return {
            bookingId: data.bookingId,
            accessToken: data.accessToken,
            expiresAt: data.expiresAt,
        };
    },
    async detail(access, signal) {
        const data = await request(
            `/${encodeURIComponent(access.bookingId)}`,
            signal,
            undefined,
            access.accessToken,
        );
        if (!booking(data) || data.id !== access.bookingId) return invalid();
        return {
            id: data.id,
            reference: data.reference,
            status: data.status,
            checkIn: data.checkIn,
            checkOut: data.checkOut,
            guests: data.guests,
            guest: { name: data.guest.name, email: data.guest.email, phone: data.guest.phone },
            room: { name: data.room.name },
            nightlyRates: data.nightlyRates.map((night) => ({
                date: night.date,
                priceVnd: night.priceVnd,
            })),
            services:
                data.services?.map(
                    ({ id, name, date, quantity, status, amountVnd, chargeStatus }) => ({
                        id,
                        name,
                        date,
                        quantity,
                        status,
                        amountVnd,
                        chargeStatus,
                    }),
                ) ?? [],
            roomSubtotalVnd: data.roomSubtotalVnd,
            totalVnd: data.totalVnd,
            currency: data.currency,
            policy: { version: data.policy.version, terms: data.policy.terms },
            cancellationDeadlineAt: data.cancellationDeadlineAt,
            createdAt: data.createdAt,
            cancelledAt: data.cancelledAt,
        };
    },
    async preview(access, signal) {
        const data = await request(
            `/${encodeURIComponent(access.bookingId)}/cancellation-preview`,
            signal,
            undefined,
            access.accessToken,
        );
        if (
            !isRecord(data) ||
            data.bookingId !== access.bookingId ||
            !reference(data.reference) ||
            !isBookingStatus(data.status) ||
            typeof data.canCancel !== 'boolean' ||
            !timestamp(data.deadlineAt) ||
            !timestamp(data.evaluatedAt) ||
            typeof data.nightsToRelease !== 'number' ||
            !Number.isInteger(data.nightsToRelease) ||
            data.nightsToRelease < 0 ||
            data.nightsToRelease > 30 ||
            (data.unavailableReason !== null &&
                data.unavailableReason !== 'ALREADY_CANCELLED' &&
                data.unavailableReason !== 'NOT_CONFIRMED' &&
                data.unavailableReason !== 'DEADLINE_PASSED')
        )
            return invalid();
        if (
            (data.canCancel &&
                (data.status !== 'CONFIRMED' ||
                    data.unavailableReason !== null ||
                    data.nightsToRelease < 1)) ||
            (!data.canCancel && (data.unavailableReason === null || data.nightsToRelease !== 0))
        )
            return invalid();
        return {
            bookingId: access.bookingId,
            reference: data.reference,
            status: data.status,
            canCancel: data.canCancel,
            unavailableReason: data.unavailableReason,
            deadlineAt: data.deadlineAt,
            evaluatedAt: data.evaluatedAt,
            nightsToRelease: data.nightsToRelease,
        };
    },
    async cancel(access, signal) {
        const data = await request(
            `/${encodeURIComponent(access.bookingId)}/cancellation`,
            signal,
            {},
            access.accessToken,
        );
        if (
            !isRecord(data) ||
            data.bookingId !== access.bookingId ||
            !reference(data.reference) ||
            data.status !== 'CANCELLED' ||
            !timestamp(data.cancelledAt)
        )
            return invalid();
        return {
            bookingId: access.bookingId,
            reference: data.reference,
            status: data.status,
            cancelledAt: data.cancelledAt,
        };
    },
};
