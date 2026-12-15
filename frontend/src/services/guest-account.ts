import { isRecord, isVnpayPaymentUrl } from './bookings';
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
    guests: number;
    children?: number;
    roomCount: number;
    checkout: CheckoutState | null;
}
const blockedCheckoutStates = ['EXPIRED', 'FAILED', 'REVIEW', 'UNAVAILABLE'] as const;
type BlockedCheckoutState = (typeof blockedCheckoutStates)[number];
type CheckoutState =
    { state: 'READY'; expiresAt: string; expiresInMs: number } | { state: BlockedCheckoutState };

function isBlockedCheckoutState(value: unknown): value is BlockedCheckoutState {
    return blockedCheckoutStates.some((state) => state === value);
}
function isCheckoutState(value: unknown): value is CheckoutState {
    return (
        isRecord(value) &&
        (isBlockedCheckoutState(value.state) ||
            (value.state === 'READY' &&
                typeof value.expiresAt === 'string' &&
                Number.isFinite(Date.parse(value.expiresAt)) &&
                typeof value.expiresInMs === 'number' &&
                Number.isSafeInteger(value.expiresInMs) &&
                value.expiresInMs > 0))
    );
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
        typeof row.paymentChoice === 'string' &&
        typeof row.guests === 'number' &&
        Number.isInteger(row.guests) &&
        row.guests >= 1 &&
        row.guests <= 20 &&
        (row.children === undefined ||
            (typeof row.children === 'number' &&
                Number.isInteger(row.children) &&
                row.children >= 0 &&
                row.children < row.guests)) &&
        typeof row.roomCount === 'number' &&
        Number.isInteger(row.roomCount) &&
        row.roomCount >= 1 &&
        row.roomCount <= 4 &&
        (row.checkout === null || isCheckoutState(row.checkout))
    );
}
export async function reservations() {
    const rows = await request('/reservations');
    if (!Array.isArray(rows) || !rows.every(isReservation))
        throw new Error('Unable to read reservations.');
    return rows;
}
export async function resumeGuestCheckout(id: string) {
    const data = await request(
        '/reservations/' + encodeURIComponent(id) + '/checkout/resume',
        'POST',
    );
    if (isRecord(data)) {
        if (data.state === 'READY' && isVnpayPaymentUrl(data.paymentUrl))
            return { state: data.state, paymentUrl: data.paymentUrl } as const;
        if (data.state === 'RESERVATION' || isBlockedCheckoutState(data.state))
            return { state: data.state } as const;
    }
    throw new Error('Unable to read checkout status.');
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
