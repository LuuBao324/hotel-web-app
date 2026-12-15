import type { StayQuery } from '../types/availability';

export function hotelToday(): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());
    const value = (type: Intl.DateTimeFormatPartTypes) =>
        parts.find((part) => part.type === type)?.value;
    return `${value('year')}-${value('month')}-${value('day')}`;
}

export function addDays(date: string, days: number): string {
    const result = new Date(`${date}T00:00:00Z`);
    result.setUTCDate(result.getUTCDate() + days);
    return result.toISOString().slice(0, 10);
}

export function defaultStay(): StayQuery {
    const checkIn = addDays(hotelToday(), 7);
    return { checkIn, checkOut: addDays(checkIn, 2), guests: 2 };
}

export function formatDate(date: string, withYear = false): string {
    return new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        year: withYear ? 'numeric' : undefined,
        timeZone: 'UTC',
    }).format(new Date(`${date}T00:00:00Z`));
}

export function formatVnd(amount: number | bigint): string {
    return new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(amount);
}

export function roomCountFromQuery(value: unknown, fallback: number): number {
    return typeof value === 'string' && /^[1-4]$/.test(value) ? Number(value) : fallback;
}

export function roomTypeIdFromQuery(value: unknown): number | null {
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
}

export function stayQueryParams(stay: StayQuery): Record<string, string> {
    return {
        checkIn: stay.checkIn,
        checkOut: stay.checkOut,
        guests: String(stay.guests),
        ...(stay.children === undefined ? {} : { children: String(stay.children) }),
    };
}

export function staySearchParams(stay: StayQuery, roomCount: number) {
    return { ...stayQueryParams(stay), rooms: String(roomCount) };
}

export function roomSelectionLocation(stay: StayQuery, roomCount: number) {
    return {
        name: 'booking',
        params: { id: 'group' },
        query: { ...staySearchParams(stay, roomCount), view: 'room-1' },
    };
}

export function partyLabel(guests: number, children?: number): string {
    if (children === undefined) return `${guests} ${guests === 1 ? 'guest' : 'guests'}`;
    const adults = guests - children;
    return `${adults} ${adults === 1 ? 'adult' : 'adults'} · ${children} ${children === 1 ? 'child' : 'children'}`;
}

export function stayFromQuery(query: Record<string, unknown>): StayQuery | null {
    const { checkIn, checkOut, guests, children } = query;
    if (typeof checkIn !== 'string' || typeof checkOut !== 'string' || typeof guests !== 'string')
        return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(checkOut)) return null;
    const arrival = new Date(`${checkIn}T00:00:00Z`);
    const departure = new Date(`${checkOut}T00:00:00Z`);
    if (!Number.isFinite(arrival.getTime()) || !Number.isFinite(departure.getTime())) return null;
    if (
        arrival.toISOString().slice(0, 10) !== checkIn ||
        departure.toISOString().slice(0, 10) !== checkOut
    )
        return null;
    const nights = (departure.getTime() - arrival.getTime()) / 86400000;
    const count = Number(guests);
    if (
        checkIn < hotelToday() ||
        nights < 1 ||
        nights > 30 ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > 20
    )
        return null;
    if (children === undefined) return { checkIn, checkOut, guests: count };
    if (typeof children !== 'string' || !/^(0|[1-9]\d?)$/.test(children)) return null;
    const childCount = Number(children);
    if (childCount >= count) return null;
    return { checkIn, checkOut, guests: count, children: childCount };
}
