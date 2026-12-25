import { StaffApiError } from './staff-api.ts';

const columns = ['reserved', 'held', 'available', 'openTypes'] as const;
type Metric = (typeof columns)[number];
export type RoomNight = Record<Metric, number> & { date: string };
export interface RoomNightReport {
    start: string;
    end: string;
    days: RoomNight[];
}

export interface PaymentDay {
    date: string;
    collected: string;
    refunded: string;
    net: string;
}
export interface PaymentReport {
    start: string;
    end: string;
    currency: 'VND';
    days: PaymentDay[];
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

async function loadReport<T>(
    token: string,
    start: string,
    end: string,
    signal: AbortSignal,
    endpoint: 'room-night-report' | 'payment-report',
    isRow: (value: unknown, date: string) => value is T,
): Promise<{ days: T[]; currency: unknown }> {
    const response = await fetch(
        '/api/v1/staff/bookings/' + endpoint + '?' + new URLSearchParams({ start, end }),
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
                ? 'Choose 1–31 hotel days. The end date is excluded.'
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
        !Number.isInteger(nights) ||
        nights < 1 ||
        nights > 31 ||
        data.days.length !== nights ||
        !data.days.every((row, index) =>
            isRow(row, new Date(first + index * 86400000).toISOString().slice(0, 10)),
        )
    ) {
        throw new StaffApiError(0, 'The server returned an incomplete report. Try again.');
    }
    return { days: data.days, currency: data.currency };
}

export async function getRoomNightReport(
    token: string,
    start: string,
    end: string,
    signal: AbortSignal,
): Promise<RoomNightReport> {
    const { days } = await loadReport(token, start, end, signal, 'room-night-report', isDay);
    return { start, end, days };
}

function isPaymentDay(value: unknown, date: string): value is PaymentDay {
    if (!record(value) || value.date !== date) return false;
    const { collected, refunded, net } = value;
    return (
        typeof collected === 'string' &&
        /^\d+$/.test(collected) &&
        typeof refunded === 'string' &&
        /^\d+$/.test(refunded) &&
        net === (BigInt(collected) - BigInt(refunded)).toString()
    );
}

export async function getPaymentReport(
    token: string,
    start: string,
    end: string,
    signal: AbortSignal,
): Promise<PaymentReport> {
    const { days, currency } = await loadReport(
        token,
        start,
        end,
        signal,
        'payment-report',
        isPaymentDay,
    );
    if (currency !== 'VND') throw new StaffApiError(0, 'The server returned an invalid currency.');
    return { start, end, days, currency };
}

export function paymentCsv({ days }: PaymentReport): string {
    return (
        [
            'Hotel date,Collected VND,Refunded VND,Net VND',
            ...days.map(({ date, collected, refunded, net }) =>
                [date, collected, refunded, net].join(','),
            ),
        ].join('\r\n') + '\r\n'
    );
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
