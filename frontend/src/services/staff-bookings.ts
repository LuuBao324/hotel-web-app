import { StaffApiError } from './staff-api.ts';

export interface StaffBooking {
    id: string;
    reference: string;
    status: 'CONFIRMED' | 'CANCELLED';
    checkIn: string;
    checkOut: string;
    guests: number;
    guestName: string;
    roomNameSnapshot: string;
    totalVnd: string;
    currency: 'VND';
}
export interface BookingEvent {
    eventType: 'CREATED' | 'CANCELLED';
    previousStatus: 'CONFIRMED' | 'CANCELLED' | null;
    newStatus: 'CONFIRMED' | 'CANCELLED';
    reason: string | null;
    createdAt: string;
}
export interface StaffBookingDetail extends StaffBooking {
    guestEmail: string;
    guestPhone: string;
    roomSubtotalVnd: string;
    policySnapshot: { version: string; terms: string };
    cancellationDeadlineAt: string;
    createdAt: string;
    cancelledAt: string | null;
    nights: { date: string; priceVnd: number; releasedAt: string | null }[];
    events: BookingEvent[];
    hasMoreEvents: boolean;
}
export interface BookingFilters {
    arrivalFrom: string;
    arrivalTo: string;
    status?: string;
    reference?: string;
}
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function date(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(`${value}T00:00:00Z`))
    );
}
function timestamp(value: unknown): value is string {
    return typeof value === 'string' && Number.isFinite(Date.parse(value));
}
function money(value: unknown): value is string {
    return typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value);
}
function status(value: unknown): value is StaffBooking['status'] {
    return value === 'CONFIRMED' || value === 'CANCELLED';
}
function summary(value: unknown): value is StaffBooking {
    return (
        record(value) &&
        typeof value.id === 'string' &&
        /^[0-9a-f-]{36}$/i.test(value.id) &&
        typeof value.reference === 'string' &&
        status(value.status) &&
        date(value.checkIn) &&
        date(value.checkOut) &&
        typeof value.guests === 'number' &&
        Number.isInteger(value.guests) &&
        value.guests > 0 &&
        typeof value.guestName === 'string' &&
        typeof value.roomNameSnapshot === 'string' &&
        money(value.totalVnd) &&
        value.currency === 'VND'
    );
}
function detail(value: unknown): value is StaffBookingDetail {
    return (
        summary(value) &&
        record(value) &&
        typeof value.guestEmail === 'string' &&
        typeof value.guestPhone === 'string' &&
        money(value.roomSubtotalVnd) &&
        record(value.policySnapshot) &&
        typeof value.policySnapshot.version === 'string' &&
        typeof value.policySnapshot.terms === 'string' &&
        timestamp(value.cancellationDeadlineAt) &&
        timestamp(value.createdAt) &&
        (value.cancelledAt === null || timestamp(value.cancelledAt)) &&
        typeof value.hasMoreEvents === 'boolean' &&
        Array.isArray(value.nights) &&
        value.nights.length <= 30 &&
        value.nights.length > 0 &&
        value.nights.every(
            (night) =>
                record(night) &&
                date(night.date) &&
                typeof night.priceVnd === 'number' &&
                Number.isSafeInteger(night.priceVnd) &&
                night.priceVnd >= 0 &&
                (night.releasedAt === null || timestamp(night.releasedAt)),
        ) &&
        Array.isArray(value.events) &&
        value.events.length <= 20 &&
        value.events.every(
            (event) =>
                record(event) &&
                (event.eventType === 'CREATED' || event.eventType === 'CANCELLED') &&
                (event.previousStatus === null || status(event.previousStatus)) &&
                status(event.newStatus) &&
                (event.reason === null || typeof event.reason === 'string') &&
                timestamp(event.createdAt),
        )
    );
}
export class StaffBookingApiError extends StaffApiError {
    readonly code: string;
    constructor(status: number, code: string, message: string) {
        super(status, message);
        this.code = code;
    }
}
function invalid(): never {
    throw new StaffBookingApiError(
        0,
        'INVALID_RESPONSE',
        'The booking response could not be read. Please try again.',
    );
}
async function request(token: string, path: string): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1/staff/bookings${path}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(20000),
        });
    } catch {
        throw new StaffBookingApiError(
            0,
            'NETWORK_ERROR',
            'Bookings could not be loaded. Please try again.',
        );
    }
    let result: unknown;
    try {
        result = await response.json();
    } catch {
        return invalid();
    }
    if (!response.ok) {
        const code =
            record(result) && typeof result.code === 'string' ? result.code : 'REQUEST_FAILED';
        const messages: Record<string, string> = {
            BOOKING_NOT_FOUND: 'This booking could not be found.',
            VALIDATION_ERROR:
                'Choose an arrival range of 1–93 days, a valid status and an exact booking reference if supplied.',
            FORBIDDEN: 'Your staff account cannot access bookings.',
        };
        throw new StaffBookingApiError(
            response.status,
            code,
            response.status === 401
                ? 'Sign in to continue.'
                : (messages[code] ?? 'Bookings could not be loaded. Please try again.'),
        );
    }
    return result;
}
export const staffBookingsApi = {
    async list(
        token: string,
        filters: BookingFilters,
        cursor?: string,
    ): Promise<{ data: StaffBooking[]; pagination: { nextCursor: string | null } }> {
        const query = new URLSearchParams({
            arrivalFrom: filters.arrivalFrom,
            arrivalTo: filters.arrivalTo,
            limit: '20',
        });
        if (filters.status) query.set('status', filters.status);
        if (filters.reference) query.set('reference', filters.reference);
        if (cursor) query.set('cursor', cursor);
        const result = await request(token, `?${query}`);
        if (
            !record(result) ||
            !Array.isArray(result.data) ||
            result.data.length > 20 ||
            !result.data.every(summary) ||
            !record(result.pagination) ||
            !(
                result.pagination.nextCursor === null ||
                typeof result.pagination.nextCursor === 'string'
            )
        )
            return invalid();
        return { data: result.data, pagination: { nextCursor: result.pagination.nextCursor } };
    },
    async detail(token: string, id: string): Promise<StaffBookingDetail> {
        const result = await request(token, `/${encodeURIComponent(id)}`);
        if (!record(result) || !detail(result.data)) return invalid();
        return result.data;
    },
};
