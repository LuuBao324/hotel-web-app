import {
    isPolicy,
    isCheckoutReceipt,
    isReceipt,
    isRecord,
    type BookingInput,
    type BookingPolicy,
    type BookingReceipt,
    type CheckoutReceipt,
} from './bookings.ts';

export interface BookingAttempt {
    key: string;
    input: BookingInput;
    policy: BookingPolicy;
    roomName: string;
}

export interface BookingSummary {
    roomTypeId: number | null;
    roomCount?: number;
    roomName: string;
    checkIn: string;
    checkOut: string;
    guests: number;
    children?: number;
}

function calendarDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isSummary(value: unknown): value is BookingSummary {
    return (
        isRecord(value) &&
        (value.roomTypeId === null || validRoomId(value.roomTypeId)) &&
        (value.roomCount === undefined ||
            (typeof value.roomCount === 'number' &&
                Number.isInteger(value.roomCount) &&
                value.roomCount >= 1 &&
                value.roomCount <= 4)) &&
        typeof value.roomName === 'string' &&
        calendarDate(value.checkIn) &&
        calendarDate(value.checkOut) &&
        Number.isInteger(value.guests) &&
        Date.parse(value.checkOut) > Date.parse(value.checkIn) &&
        (Date.parse(value.checkOut) - Date.parse(value.checkIn)) / 86400000 <= 30 &&
        Number(value.guests) >= 1 &&
        Number(value.guests) <= 20 &&
        (value.children === undefined ||
            (typeof value.children === 'number' &&
                Number.isInteger(value.children) &&
                value.children >= 0 &&
                value.children < Number(value.guests)))
    );
}

export type SavedBooking =
    | { status: 'pending'; attempt: BookingAttempt }
    | { status: 'confirmed'; receipt: BookingReceipt; summary: BookingSummary }
    | { status: 'checkout'; receipt: CheckoutReceipt; summary: BookingSummary };

const storageKey = 'serein.booking-attempt.v1';

function validRoomId(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647;
}

function validRoomSelection(value: unknown, guests: unknown, children: unknown): boolean {
    if (!Array.isArray(value) || value.length < 1 || value.length > 4) return false;
    let count = 0;
    let occupancyCount = 0;
    let occupancyTotal = 0;
    let childTotal = 0;
    for (const item of value) {
        if (
            !isRecord(item) ||
            !validRoomId(item.roomTypeId) ||
            typeof item.quantity !== 'number' ||
            !Number.isInteger(item.quantity) ||
            item.quantity < 1 ||
            item.quantity > 4
        )
            return false;
        count += item.quantity;
        if (children === undefined) {
            if (item.children !== undefined) return false;
        } else {
            if (
                typeof item.children !== 'number' ||
                !Number.isInteger(item.children) ||
                item.children < 0 ||
                typeof item.guests !== 'number' ||
                item.children >= item.guests
            )
                return false;
            childTotal += item.children;
        }
        if (item.guests !== undefined) {
            if (
                item.quantity !== 1 ||
                typeof item.guests !== 'number' ||
                !Number.isInteger(item.guests) ||
                item.guests < 1 ||
                item.guests > 20
            )
                return false;
            occupancyCount++;
            occupancyTotal += item.guests;
        }
    }
    return (
        count >= 1 &&
        count <= 4 &&
        (children === undefined || childTotal === children) &&
        (occupancyCount === 0 || (occupancyCount === count && occupancyTotal === guests))
    );
}

function isAttempt(value: unknown): value is BookingAttempt {
    if (
        !isRecord(value) ||
        typeof value.key !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.key) ||
        typeof value.roomName !== 'string' ||
        !isPolicy(value.policy) ||
        !isRecord(value.input)
    )
        return false;
    const input = value.input;
    return (
        isSummary({ ...input, roomTypeId: input.roomTypeId ?? null, roomName: value.roomName }) &&
        (input.rooms === undefined
            ? validRoomId(input.roomTypeId)
            : input.roomTypeId === undefined &&
              validRoomSelection(input.rooms, input.guests, input.children)) &&
        Number.isInteger(input.guests) &&
        Number(input.guests) >= 1 &&
        Number(input.guests) <= 20 &&
        typeof input.checkIn === 'string' &&
        typeof input.checkOut === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(input.checkIn) &&
        /^\d{4}-\d{2}-\d{2}$/.test(input.checkOut) &&
        isRecord(input.guest) &&
        typeof input.guest.name === 'string' &&
        typeof input.guest.email === 'string' &&
        typeof input.guest.phone === 'string' &&
        typeof input.reviewedTotalVnd === 'string' &&
        /^(0|[1-9]\d{0,13})$/.test(input.reviewedTotalVnd) &&
        input.reviewedPolicyVersion === value.policy.version
    );
}

export function readSavedBooking(ownerId?: string): SavedBooking | null {
    const raw = sessionStorage.getItem(ownerId ? storageKey + '.' + ownerId : storageKey);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (isRecord(value) && value.status === 'pending' && isAttempt(value.attempt)) {
        // A pending request may have succeeded before arrival passed; it must still be replayable.
        return { status: 'pending', attempt: value.attempt };
    }
    if (
        isRecord(value) &&
        value.status === 'confirmed' &&
        isReceipt(value.receipt) &&
        isSummary(value.summary)
    ) {
        return { status: 'confirmed', receipt: value.receipt, summary: value.summary };
    }
    if (
        isRecord(value) &&
        value.status === 'checkout' &&
        isCheckoutReceipt(value.receipt) &&
        isSummary(value.summary)
    )
        return { status: 'checkout', receipt: value.receipt, summary: value.summary };
    throw new Error('The saved request could not be read safely.');
}

export function saveBooking(value: SavedBooking, ownerId?: string): void {
    sessionStorage.setItem(
        ownerId ? storageKey + '.' + ownerId : storageKey,
        JSON.stringify(value),
    );
}

export function clearSavedBooking(ownerId?: string): void {
    sessionStorage.removeItem(ownerId ? storageKey + '.' + ownerId : storageKey);
}

function findCheckout(attemptId: string) {
    try {
        for (const key of Object.keys(sessionStorage)) {
            if (key !== storageKey && !key.startsWith(storageKey + '.')) continue;
            const ownerId = key === storageKey ? undefined : key.slice(storageKey.length + 1);
            try {
                const saved = readSavedBooking(ownerId);
                if (saved?.status === 'checkout' && saved.receipt.attemptId === attemptId)
                    return { key, ownerId, receipt: saved.receipt, summary: saved.summary };
            } catch {
                // Preserve unreadable requests for the original checkout recovery flow.
            }
        }
    } catch {
        // Payment status remains readable when this browser blocks storage.
    }
    return null;
}

export function readCheckoutReturn(attemptId: string) {
    const saved = findCheckout(attemptId);
    return saved
        ? { owned: Boolean(saved.ownerId), receipt: saved.receipt, summary: saved.summary }
        : null;
}

export function discardCheckout(attemptId: string): void {
    const saved = findCheckout(attemptId);
    if (!saved) return;
    try {
        sessionStorage.removeItem(saved.key);
    } catch {
        // Searching again remains possible when this browser blocks storage.
    }
}
