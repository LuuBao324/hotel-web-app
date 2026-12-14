import { isRecord } from './bookings.ts';
import type { GuestAccess } from './guest-booking-api';

export interface EmailStay {
    id: string;
    reference: string;
    roomNameSnapshot: string;
    checkIn: string;
    checkOut: string;
    totalVnd: string;
    status: string;
    owned?: boolean;
    verified?: boolean;
}
function isStay(value: unknown): value is EmailStay {
    return (
        isRecord(value) &&
        typeof value.id === 'string' &&
        typeof value.reference === 'string' &&
        typeof value.roomNameSnapshot === 'string' &&
        typeof value.checkIn === 'string' &&
        typeof value.checkOut === 'string' &&
        typeof value.totalVnd === 'string' &&
        /^\d+$/.test(value.totalVnd) &&
        typeof value.status === 'string'
    );
}
async function request(path: string, body: object): Promise<unknown> {
    const response = await fetch('/api/v1/booking-email' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) {
        if (response.status === 429)
            throw new Error('Too many requests. Please wait before trying again.');
        if (response.status === 401)
            throw new Error('This link or code is invalid or has expired.');
        throw new Error('Booking access is temporarily unavailable.');
    }
    const result: unknown = await response.json();
    if (!isRecord(result)) throw new Error('Booking access is temporarily unavailable.');
    return result.data;
}
let initialToken: string | null = null;
export function captureBookingViewLocation(
    location: Pick<Location, 'pathname' | 'hash'>,
    history: Pick<History, 'replaceState'>,
): void {
    if (!/^\/booking-access\/?$/.test(location.pathname)) return;
    const match = /^#view=([A-Za-z0-9_-]{43})$/.exec(location.hash);
    if (match) {
        try {
            history.replaceState(null, '', location.pathname);
            initialToken = match[1];
        } catch {
            initialToken = null;
        }
    }
}
if (typeof window !== 'undefined') captureBookingViewLocation(window.location, window.history);

export function hasViewToken(): boolean {
    return initialToken !== null;
}
export function takeViewToken() {
    const value = initialToken;
    initialToken = null;
    return value;
}
export async function readView(token: string) {
    const stay = await request('/view', { token });
    if (!isStay(stay)) throw new Error('Could not read your reservation.');
    return stay;
}
export async function requestCode(input: { email: string } | { viewToken: string }) {
    const result = await request('/codes', input);
    if (!isRecord(result) || typeof result.challengeId !== 'string')
        throw new Error('Could not request a code.');
    return result.challengeId;
}
export async function exchangeCode(challengeId: string, code: string) {
    const result = await request('/codes/exchange', { challengeId, code });
    if (!isRecord(result) || typeof result.accessToken !== 'string')
        throw new Error('Could not verify the code.');
    return result.accessToken;
}
export async function emailReservations(accessToken: string) {
    const result = await request('/reservations', { accessToken });
    if (!Array.isArray(result) || !result.every(isStay))
        throw new Error('Could not load your reservations.');
    return result;
}
export async function emailReservationAccess(
    accessToken: string,
    bookingId: string,
): Promise<GuestAccess> {
    const result = await request('/reservations/access', { accessToken, bookingId });
    if (
        !isRecord(result) ||
        result.bookingId !== bookingId ||
        typeof result.accessToken !== 'string' ||
        typeof result.expiresAt !== 'string'
    )
        throw new Error('Could not open this reservation.');
    return { bookingId, accessToken: result.accessToken, expiresAt: result.expiresAt };
}
