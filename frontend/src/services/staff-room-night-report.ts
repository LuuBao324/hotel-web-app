import { StaffApiError } from './staff-api.ts';

const columns = ['reserved', 'held', 'available', 'openTypes'] as const;
type Metric = (typeof columns)[number];
export type RoomNight = Record<Metric, number> & { date: string };
export interface RoomNightReport {
    start: string;
    end: string;
    days: RoomNight[];
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function isDay(value: unknown, date: string): value is RoomNight {
    return (
        record(value) &&
        value.date === date &&
        columns.every((column) => {
            const count = value[column];
            return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
        })
    );
}

export async function getRoomNightReport(
    token: string,
    start: string,
    end: string,
    signal: AbortSignal,
): Promise<RoomNightReport> {
    const response = await fetch(
        '/api/v1/staff/bookings/room-night-report?' + new URLSearchParams({ start, end }),
        {
            headers: { Authorization: 'Bearer ' + token },
            cache: 'no-store',
            signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        },
    );
    if (!response.ok)
        throw new StaffApiError(
            response.status,
            response.status === 422
                ? 'Choose 1–31 hotel nights. The end date is excluded.'
                : 'The report could not be loaded. Try again.',
        );
    const body: unknown = await response.json();
    const data = record(body) ? body.data : null;
    const first = Date.parse(start + 'T00:00:00Z');
    const nights = (Date.parse(end + 'T00:00:00Z') - first) / 86400000;
    if (
        !record(data) ||
        data.start !== start ||
        data.end !== end ||
        !Array.isArray(data.days) ||
        nights < 1 ||
        nights > 31 ||
        data.days.length !== nights ||
        !data.days.every((row, index) =>
            isDay(row, new Date(first + index * 86400000).toISOString().slice(0, 10)),
        )
    ) {
        throw new StaffApiError(0, 'The server returned an incomplete report. Try again.');
    }
    return { start, end, days: data.days };
}

export function roomNightCsv(report: RoomNightReport): string {
    return (
        [
            'Hotel night,Reserved,Payment holds,Available for sale,Open room types',
            ...report.days.map((day) =>
                [day.date, ...columns.map((column) => day[column])].join(','),
            ),
        ].join('\r\n') + '\r\n'
    );
}
