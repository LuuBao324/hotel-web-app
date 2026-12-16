import { StaffApiError } from './staff-api.ts';
import { isBookingStatus, type BookingStatus } from './booking-status.ts';
import { isAgreementSnapshot, type AgreementSnapshot } from './booking-agreements.ts';
import { isReceipt, type BookingInput, type BookingReceipt } from './bookings.ts';

export type DeskBookingSource = 'WALK_IN' | 'PHONE';

export interface StaffBooking {
    id: string;
    reference: string;
    status: BookingStatus;
    checkIn: string;
    checkOut: string;
    guests: number;
    guestName: string;
    roomNameSnapshot: string;
    totalVnd: string;
    currency: 'VND';
}
export interface BookingEvent {
    eventType:
        | 'CREATED'
        | 'CANCELLED'
        | 'ROOM_ASSIGNED'
        | 'ROOM_UNASSIGNED'
        | 'CHECKED_IN'
        | 'CHECKED_OUT'
        | 'NO_SHOW'
        | 'STAY_CHANGED'
        | 'OWNER_LINKED'
        | 'BOOKING_ROOM_UPDATED';
    previousStatus: BookingStatus | null;
    newStatus: BookingStatus;
    reason: string | null;
    createdAt: string;
}
export interface StaffBookingRoom {
    position: number;
    roomNameSnapshot: string;
    guestCount: number | null;
    childCount?: number | null;
    status: BookingStatus;
    assignedRoom: { id: number; number: string; floor: number } | null;
    checkedInAt: string | null;
    checkedOutAt: string | null;
    noShowAt: string | null;
}
export interface StaffBookingDetail extends StaffBooking {
    rooms?: StaffBookingRoom[];
    childCount?: number;
    version: number;
    roomTypeId: number;
    assignedRoom: { id: number; number: string; floor: number } | null;
    checkedInAt: string | null;
    checkedOutAt: string | null;
    noShowAt: string | null;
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
    agreements: {
        version: number;
        snapshot: AgreementSnapshot;
        reason: string | null;
        createdAt: string;
    }[];
    hasMoreAgreements: boolean;
}
export interface BookingFilters {
    arrivalFrom: string;
    arrivalTo: string;
    status?: string;
    reference?: string;
    needsRoom?: boolean;
}
export interface CancellationPreview {
    bookingId: string;
    reference: string;
    status: StaffBooking['status'];
    canCancel: boolean;
    unavailableReason: 'ALREADY_CANCELLED' | 'DEADLINE_PASSED' | 'NOT_CONFIRMED' | null;
    deadlineAt: string;
    evaluatedAt: string;
    nightsToRelease: number;
}
export interface CancellationReceipt {
    bookingId: string;
    reference: string;
    status: 'CANCELLED';
    cancelledAt: string;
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
    return isBookingStatus(value);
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
function groupRooms(value: unknown): boolean {
    return (
        value === undefined ||
        (Array.isArray(value) &&
            value.length >= 2 &&
            value.length <= 4 &&
            value.every(
                (unit, index) =>
                    record(unit) &&
                    unit.position === index + 1 &&
                    typeof unit.roomNameSnapshot === 'string' &&
                    status(unit.status) &&
                    (unit.guestCount === null ||
                        (Number.isInteger(unit.guestCount) &&
                            Number(unit.guestCount) >= 1 &&
                            Number(unit.guestCount) <= 20)) &&
                    (unit.childCount === undefined ||
                        unit.childCount === null ||
                        (Number.isInteger(unit.childCount) &&
                            Number(unit.childCount) >= 0 &&
                            Number(unit.childCount) < Number(unit.guestCount))) &&
                    (unit.assignedRoom === null ||
                        (record(unit.assignedRoom) &&
                            Number.isSafeInteger(unit.assignedRoom.id) &&
                            Number(unit.assignedRoom.id) > 0 &&
                            typeof unit.assignedRoom.number === 'string' &&
                            Number.isInteger(unit.assignedRoom.floor))) &&
                    [unit.checkedInAt, unit.checkedOutAt, unit.noShowAt].every(
                        (value) => value === null || timestamp(value),
                    ),
            ))
    );
}
function detail(value: unknown): value is StaffBookingDetail {
    return (
        summary(value) &&
        record(value) &&
        groupRooms(value.rooms) &&
        (value.childCount === undefined ||
            (Number.isInteger(value.childCount) &&
                Number(value.childCount) >= 0 &&
                Number(value.childCount) < value.guests)) &&
        typeof value.version === 'number' &&
        Number.isSafeInteger(value.version) &&
        value.version > 0 &&
        typeof value.roomTypeId === 'number' &&
        Number.isSafeInteger(value.roomTypeId) &&
        value.roomTypeId > 0 &&
        (value.assignedRoom === null ||
            (record(value.assignedRoom) &&
                typeof value.assignedRoom.id === 'number' &&
                Number.isSafeInteger(value.assignedRoom.id) &&
                value.assignedRoom.id > 0 &&
                typeof value.assignedRoom.number === 'string' &&
                typeof value.assignedRoom.floor === 'number' &&
                Number.isInteger(value.assignedRoom.floor))) &&
        [value.checkedInAt, value.checkedOutAt, value.noShowAt].every(
            (time) => time === null || timestamp(time),
        ) &&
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
        typeof value.hasMoreAgreements === 'boolean' &&
        Array.isArray(value.agreements) &&
        value.agreements.length <= 10 &&
        value.agreements.every(
            (agreement) =>
                record(agreement) &&
                typeof agreement.version === 'number' &&
                Number.isSafeInteger(agreement.version) &&
                agreement.version > 0 &&
                isAgreementSnapshot(agreement.snapshot) &&
                (agreement.reason === null || typeof agreement.reason === 'string') &&
                timestamp(agreement.createdAt),
        ) &&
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
                [
                    'CREATED',
                    'CANCELLED',
                    'ROOM_ASSIGNED',
                    'ROOM_UNASSIGNED',
                    'CHECKED_IN',
                    'CHECKED_OUT',
                    'NO_SHOW',
                    'STAY_CHANGED',
                    'OWNER_LINKED',
                    'BOOKING_ROOM_UPDATED',
                ].some((type) => type === event.eventType) &&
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
async function request(
    token: string,
    path: string,
    body?: { reason: string } | { source: DeskBookingSource; booking: BookingInput },
    key?: string,
): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1/staff/bookings${path}`, {
            method: body ? 'POST' : 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                ...(key ? { 'Idempotency-Key': key } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(20000),
        });
    } catch {
        throw new StaffBookingApiError(
            0,
            body ? 'RESULT_UNKNOWN' : 'NETWORK_ERROR',
            key
                ? 'The result is unknown. Retry this reservation to check safely.'
                : body
                  ? 'The cancellation result is unknown. Reload this booking before trying again.'
                  : 'Bookings could not be loaded. Please try again.',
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
            CANCELLATION_DEADLINE_PASSED:
                'The accepted cancellation deadline has passed. The booking was not cancelled.',
            BOOKING_ALLOCATION_CONFLICT:
                'This booking has inconsistent nightly allocations and requires review. No changes were made.',
            BOOKING_BUSY: 'This booking is busy. Reload it before trying again.',
            ORIGIN_REJECTED: 'Open the configured hotel website before changing a booking.',
            BOOKING_NOT_FOUND: 'This booking could not be found.',
            ROOM_UNAVAILABLE: 'A selected room is no longer available. Search again.',
            PRICE_CHANGED: 'The rate has changed. Search again to review the latest price.',
            POLICY_CHANGED: 'Booking terms have changed. Search again to review them.',
            STAY_EXPIRED: 'The arrival date has passed. Choose new dates.',
            IDEMPOTENCY_CONFLICT:
                'This request does not match the original. Check the reservations list.',
            VALIDATION_ERROR: key
                ? 'Check the room selection, guest contact and stay dates.'
                : body
                  ? 'Enter a cancellation reason from 1 to 500 characters.'
                  : 'Choose an arrival range of 1–93 days, a valid status and an exact booking reference if supplied.',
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
    async create(
        token: string,
        source: DeskBookingSource,
        booking: BookingInput,
        key: string,
    ): Promise<BookingReceipt> {
        const result = await request(token, '', { source, booking }, key);
        if (!record(result) || !isReceipt(result.data)) return invalid();
        return result.data;
    },
    async cancellationPreview(token: string, id: string): Promise<CancellationPreview> {
        const result = await request(token, `/${encodeURIComponent(id)}/cancellation-preview`);
        if (!record(result) || !record(result.data)) return invalid();
        const value = result.data;
        if (
            value.bookingId !== id ||
            typeof value.reference !== 'string' ||
            !status(value.status) ||
            typeof value.canCancel !== 'boolean' ||
            !(
                value.unavailableReason === null ||
                value.unavailableReason === 'ALREADY_CANCELLED' ||
                value.unavailableReason === 'NOT_CONFIRMED' ||
                value.unavailableReason === 'DEADLINE_PASSED'
            ) ||
            !timestamp(value.deadlineAt) ||
            !timestamp(value.evaluatedAt) ||
            typeof value.nightsToRelease !== 'number' ||
            !Number.isInteger(value.nightsToRelease) ||
            value.nightsToRelease < 0 ||
            value.nightsToRelease > 30 ||
            (value.canCancel &&
                (value.status !== 'CONFIRMED' ||
                    value.unavailableReason !== null ||
                    value.nightsToRelease === 0))
        )
            return invalid();
        return {
            bookingId: value.bookingId,
            reference: value.reference,
            status: value.status,
            canCancel: value.canCancel,
            unavailableReason: value.unavailableReason,
            deadlineAt: value.deadlineAt,
            evaluatedAt: value.evaluatedAt,
            nightsToRelease: value.nightsToRelease,
        };
    },
    async cancel(token: string, id: string, reason: string): Promise<CancellationReceipt> {
        const result = await request(token, `/${encodeURIComponent(id)}/cancellation`, { reason });
        if (
            !record(result) ||
            !record(result.data) ||
            result.data.bookingId !== id ||
            typeof result.data.reference !== 'string' ||
            result.data.status !== 'CANCELLED' ||
            !timestamp(result.data.cancelledAt)
        )
            return invalid();
        return {
            bookingId: result.data.bookingId,
            reference: result.data.reference,
            status: result.data.status,
            cancelledAt: result.data.cancelledAt,
        };
    },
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
        if (filters.needsRoom) query.set('needsRoom', 'true');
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
