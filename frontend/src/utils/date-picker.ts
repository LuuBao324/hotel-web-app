import { addDays } from './stay.ts';

export function calendarMonth(month: string): (string | null)[] {
    const first = new Date(month + 'T00:00:00Z');
    const padding = (first.getUTCDay() + 6) % 7;
    const length = new Date(
        Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
    ).getUTCDate();
    return [
        ...Array<null>(padding).fill(null),
        ...Array.from({ length }, (_, index) => addDays(month, index)),
    ];
}

export function moveCalendarMonth(date: string, offset: number): string {
    const value = new Date(date + 'T00:00:00Z');
    const target = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + offset, 1));
    const lastDay = new Date(
        Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
    ).getUTCDate();
    target.setUTCDate(Math.min(value.getUTCDate(), lastDay));
    return target.toISOString().slice(0, 10);
}

export function calendarDateAllowed(
    date: string,
    minimum: string,
    start: string,
    limit?: number,
): boolean {
    return (!minimum || date >= minimum) && (!start || !limit || date <= addDays(start, limit));
}
