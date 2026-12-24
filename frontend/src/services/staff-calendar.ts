import { request, RoomTypeApiError } from './staff-room-types.ts';

export interface CalendarDay {
    date: string;
    pricePerNight: number | null;
    allotment: number | null;
    blocked: number | null;
    maintenanceBlocked: number;
    stopSell: boolean | null;
    booked: number;
    available: number;
}
export interface RoomCalendar {
    room: { id: number; name: string; version: number };
    start: string;
    end: string;
    days: CalendarDay[];
}
export interface CalendarUpdate {
    start: string;
    end: string;
    expectedVersion: number;
    pricePerNight: number;
    allotment: number;
    blocked: number;
    stopSell: boolean;
}
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function integer(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function nullableInteger(value: unknown): value is number | null {
    return value === null || integer(value);
}
function day(value: unknown): value is CalendarDay {
    return (
        record(value) &&
        typeof value.date === 'string' &&
        nullableInteger(value.pricePerNight) &&
        nullableInteger(value.allotment) &&
        nullableInteger(value.blocked) &&
        integer(value.maintenanceBlocked) &&
        (value.stopSell === null || typeof value.stopSell === 'boolean') &&
        integer(value.booked) &&
        integer(value.available)
    );
}
function calendar(result: unknown): RoomCalendar {
    if (!record(result) || !record(result.data)) throw invalid();
    const data = result.data;
    if (
        !record(data.room) ||
        !integer(data.room.id) ||
        data.room.id < 1 ||
        !integer(data.room.version) ||
        data.room.version < 1 ||
        typeof data.room.name !== 'string' ||
        typeof data.start !== 'string' ||
        typeof data.end !== 'string' ||
        !Array.isArray(data.days) ||
        data.days.length < 1 ||
        data.days.length > 31 ||
        !data.days.every(day)
    )
        throw invalid();
    return {
        room: { id: data.room.id, name: data.room.name, version: data.room.version },
        start: data.start,
        end: data.end,
        days: data.days,
    };
}
function invalid(): RoomTypeApiError {
    return new RoomTypeApiError(
        0,
        'INVALID_RESPONSE',
        'The calendar result could not be read. Reload before saving again.',
    );
}
export const staffCalendarApi = {
    async read(token: string, id: number, start: string, end: string): Promise<RoomCalendar> {
        return calendar(
            await request(token, `/${id}/calendar?${new URLSearchParams({ start, end })}`),
        );
    },
    async update(token: string, id: number, input: CalendarUpdate): Promise<RoomCalendar> {
        return calendar(await request(token, `/${id}/calendar`, 'PUT', input));
    },
};
