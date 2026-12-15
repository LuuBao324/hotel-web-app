import { isRecord } from './bookings';
import { guestReturnPath } from '../utils/guest-return-path';
import type { GuestAccess } from './guest-booking-api';
import { isBookingStatus, type BookingStatus } from './booking-status';

export interface GuestProfile {
    id: string;
    name: string;
    email: string;
    phone: string;
}
export interface Reservation {
    id: string;
    reference: string;
    status: BookingStatus;
    roomNameSnapshot: string;
    checkIn: string;
    checkOut: string;
    totalVnd: string;
    paymentChoice: string;
}
async function request(
    path: string,
    method: 'GET' | 'POST' | 'PATCH' = 'GET',
    body: object = {},
): Promise<unknown> {
    const response = await fetch('/api/v1/guest' + path, {
        method,
        cache: 'no-store',
        signal: AbortSignal.timeout(12000),
        ...(method !== 'GET'
            ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
            : {}),
    });
    if (response.status === 422 && method === 'PATCH')
        throw new Error('Enter a name and a valid phone number or leave the phone blank.');
    if (!response.ok)
        throw new Error(
            response.status === 401
                ? 'Sign in again to view your reservations.'
                : 'The guest service is unavailable. Please try again.',
        );
    if (response.status === 204) return null;
    const result: unknown = await response.json();
    if (!isRecord(result)) throw new Error('Unexpected guest service response.');
    return result.data;
}
function isProfile(value: unknown): value is GuestProfile {
    return (
        isRecord(value) &&
        typeof value.id === 'string' &&
        typeof value.email === 'string' &&
        typeof value.name === 'string' &&
        typeof value.phone === 'string'
    );
}
export async function guestSession() {
    const data = await request('/session');
    if (
        !isRecord(data) ||
        !(data.guest === null || isProfile(data.guest)) ||
        typeof data.googleEnabled !== 'boolean' ||
        typeof data.onlineEnabled !== 'boolean'
    )
        throw new Error('Unable to read guest session.');
    return {
        guest: data.guest,
        googleEnabled: data.googleEnabled,
        onlineEnabled: data.onlineEnabled,
    };
}
export async function googleSignIn(returnPath: string) {
    const data = await request('/google/start', 'POST');
    if (
        !isRecord(data) ||
        typeof data.url !== 'string' ||
        new URL(data.url).origin !== 'https://accounts.google.com'
    )
        throw new Error('Unable to open Google sign-in.');
    sessionStorage.setItem('serein.guest.return', guestReturnPath(returnPath));
    window.location.assign(data.url);
}
export function takeReturnPath() {
    const path = sessionStorage.getItem('serein.guest.return');
    sessionStorage.removeItem('serein.guest.return');
    return guestReturnPath(path);
}
export async function guestLogout() {
    await request('/logout', 'POST');
}
export async function saveGuestProfile(name: string, phone: string): Promise<GuestProfile> {
    const data = await request('/profile', 'PATCH', { name, phone });
    if (!isProfile(data)) throw new Error('Unable to read the updated profile.');
    return data;
}
function isReservation(row: unknown): row is Reservation {
    return (
        isRecord(row) &&
        typeof row.id === 'string' &&
        typeof row.reference === 'string' &&
        isBookingStatus(row.status) &&
        typeof row.roomNameSnapshot === 'string' &&
        typeof row.checkIn === 'string' &&
        typeof row.checkOut === 'string' &&
        typeof row.totalVnd === 'string' &&
        /^\d+$/.test(row.totalVnd) &&
        typeof row.paymentChoice === 'string'
    );
}
export async function reservations() {
    const rows = await request('/reservations');
    if (!Array.isArray(rows) || !rows.every(isReservation))
        throw new Error('Unable to read reservations.');
    return rows;
}
export async function ownedAccess(id: string): Promise<GuestAccess> {
    const row = await request('/reservations/' + encodeURIComponent(id) + '/access', 'POST');
    if (
        !isRecord(row) ||
        typeof row.bookingId !== 'string' ||
        row.bookingId !== id ||
        typeof row.accessToken !== 'string' ||
        !/^bm1_[\w-]{43}$/.test(row.accessToken) ||
        typeof row.expiresAt !== 'string'
    )
        throw new Error('Unable to open reservation.');
    return { bookingId: id, accessToken: row.accessToken, expiresAt: row.expiresAt };
}
