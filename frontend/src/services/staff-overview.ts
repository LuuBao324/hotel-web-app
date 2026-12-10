import { StaffApiError } from './staff-api.ts';

export interface ArrivalSummary {
    id: string;
    reference: string;
    guestName: string;
    roomNameSnapshot: string;
    checkOut: string;
    guests: number;
}
export interface StaffOverview {
    date: string;
    timeZone: 'Asia/Ho_Chi_Minh';
    evaluatedAt: string;
    counts: { arrivals: number; departures: number; reservedRooms: number; availableRooms: number };
    arrivals: ArrivalSummary[];
    hasMoreArrivals: boolean;
}
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function date(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function count(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function invalid(): never {
    throw new StaffApiError(0, 'The workspace summary could not be read. Please refresh.');
}
export function parseStaffOverview(value: unknown): StaffOverview {
    if (
        !record(value) ||
        !date(value.date) ||
        value.timeZone !== 'Asia/Ho_Chi_Minh' ||
        typeof value.evaluatedAt !== 'string' ||
        !Number.isFinite(Date.parse(value.evaluatedAt)) ||
        !record(value.counts) ||
        !count(value.counts.arrivals) ||
        !count(value.counts.departures) ||
        !count(value.counts.reservedRooms) ||
        !count(value.counts.availableRooms) ||
        !Array.isArray(value.arrivals) ||
        value.arrivals.length > 6 ||
        typeof value.hasMoreArrivals !== 'boolean'
    )
        return invalid();
    const hotelDate = value.date;
    const arrivals = value.arrivals.map((row): ArrivalSummary => {
        if (
            !record(row) ||
            typeof row.id !== 'string' ||
            !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.id) ||
            typeof row.reference !== 'string' ||
            !/^H-[0-9A-F]{24}$/.test(row.reference) ||
            typeof row.guestName !== 'string' ||
            !row.guestName.trim() ||
            row.guestName.length > 120 ||
            typeof row.roomNameSnapshot !== 'string' ||
            row.roomNameSnapshot.length > 120 ||
            row.checkIn !== hotelDate ||
            !['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'].some((status) => status === row.status) ||
            !date(row.checkOut) ||
            row.checkOut <= hotelDate ||
            !count(row.guests) ||
            row.guests === 0
        )
            return invalid();
        return {
            id: row.id,
            reference: row.reference,
            guestName: row.guestName,
            roomNameSnapshot: row.roomNameSnapshot,
            checkOut: row.checkOut,
            guests: row.guests,
        };
    });
    if (
        arrivals.length !== Math.min(value.counts.arrivals, 6) ||
        value.hasMoreArrivals !== value.counts.arrivals > arrivals.length ||
        new Set(arrivals.map((row) => row.id)).size !== arrivals.length
    )
        return invalid();
    return {
        date: value.date,
        timeZone: value.timeZone,
        evaluatedAt: value.evaluatedAt,
        counts: {
            arrivals: value.counts.arrivals,
            departures: value.counts.departures,
            reservedRooms: value.counts.reservedRooms,
            availableRooms: value.counts.availableRooms,
        },
        arrivals,
        hasMoreArrivals: value.hasMoreArrivals,
    };
}
export async function getStaffOverview(
    token: string,
    selectedDate?: string,
): Promise<StaffOverview> {
    const query = selectedDate ? `?${new URLSearchParams({ date: selectedDate })}` : '';
    let response: Response;
    try {
        response = await fetch(`/api/v1/staff/bookings/overview${query}`, {
            headers: { Authorization: `Bearer ${token}` },
            credentials: 'omit',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
            signal: AbortSignal.timeout(20000),
        });
    } catch {
        throw new StaffApiError(0, 'The workspace could not be reached. Please try again.');
    }
    // Preserve authorization status even when a proxy returns a malformed error body.
    if (!response.ok)
        throw new StaffApiError(
            response.status,
            response.status === 401
                ? 'Sign in to continue.'
                : response.status === 403
                  ? 'Your account cannot access this workspace.'
                  : response.status === 422
                    ? 'Choose a valid hotel date.'
                    : 'The workspace could not be loaded. Please try again.',
        );
    let body: unknown;
    try {
        body = await response.json();
    } catch {
        return invalid();
    }
    if (!record(body)) return invalid();
    const result = parseStaffOverview(body.data);
    if (selectedDate && result.date !== selectedDate) return invalid();
    return result;
}
