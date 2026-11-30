export const PROPERTY_TIME_ZONE = 'Asia/Ho_Chi_Minh';
export const DAY_IN_MILLISECONDS = 86400000;

export function getPropertyDate(now: Date = new Date()): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: PROPERTY_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(now);
    const year = parts.find((part) => part.type === 'year')?.value;
    const month = parts.find((part) => part.type === 'month')?.value;
    const day = parts.find((part) => part.type === 'day')?.value;

    if (!year || !month || !day) throw new Error('Could not determine the property date.');

    return `${year}-${month}-${day}`;
}

// UTC represents a calendar date here, not the hotel's physical check-in time.
export function toCalendarDate(value: string): Date {
    return new Date(`${value}T00:00:00.000Z`);
}

export function addCalendarDays(value: string, count: number): string {
    const date = toCalendarDate(value);
    date.setUTCDate(date.getUTCDate() + count);
    return date.toISOString().slice(0, 10);
}

export function getStayDates(checkIn: string, checkOut: string): string[] {
    const dates: string[] = [];
    for (let day = checkIn; day < checkOut; day = addCalendarDays(day, 1)) dates.push(day);
    return dates;
}
