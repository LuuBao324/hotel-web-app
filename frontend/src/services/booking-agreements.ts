export interface AgreementSnapshot {
    roomTypeId: number;
    checkIn: string;
    checkOut: string;
    guests: number;
    roomName: string;
    nightlyRates: { date: string; priceVnd: string }[];
    totalVnd: string;
    currency: 'VND';
    policy: { version: string; terms: string };
    cancellationDeadlineAt: string;
}
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function date(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
const money = (value: unknown): value is string =>
    typeof value === 'string' && /^(0|[1-9]\d{0,13})$/.test(value);
export function isAgreementSnapshot(value: unknown): value is AgreementSnapshot {
    if (
        !record(value) ||
        typeof value.roomTypeId !== 'number' ||
        !Number.isSafeInteger(value.roomTypeId) ||
        value.roomTypeId < 1 ||
        !date(value.checkIn) ||
        !date(value.checkOut) ||
        typeof value.guests !== 'number' ||
        !Number.isInteger(value.guests) ||
        value.guests < 1 ||
        value.guests > 20 ||
        typeof value.roomName !== 'string' ||
        !value.roomName ||
        value.currency !== 'VND' ||
        !money(value.totalVnd) ||
        !record(value.policy) ||
        typeof value.policy.version !== 'string' ||
        !value.policy.version ||
        typeof value.policy.terms !== 'string' ||
        !value.policy.terms ||
        typeof value.cancellationDeadlineAt !== 'string' ||
        !Number.isFinite(Date.parse(value.cancellationDeadlineAt)) ||
        !Array.isArray(value.nightlyRates)
    )
        return false;
    const nights = (Date.parse(value.checkOut) - Date.parse(value.checkIn)) / 86400000;
    if (nights < 1 || nights > 30 || value.nightlyRates.length !== nights) return false;
    let total = 0n;
    for (const [index, night] of value.nightlyRates.entries()) {
        const expected = new Date(Date.parse(value.checkIn) + index * 86400000)
            .toISOString()
            .slice(0, 10);
        if (!record(night) || night.date !== expected || !money(night.priceVnd)) return false;
        total += BigInt(night.priceVnd);
    }
    return total === BigInt(value.totalVnd);
}
