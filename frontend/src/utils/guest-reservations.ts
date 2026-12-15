import type { Reservation } from '../services/guest-account';

export function groupGuestReservations(rows: Reservation[], today: string) {
    const current: Reservation[] = [];
    const past: Reservation[] = [];
    for (const row of rows) {
        const isCurrent =
            row.status === 'CHECKED_IN' ||
            ((row.status === 'CONFIRMED' ||
                (row.status === 'PENDING_PAYMENT' &&
                    row.checkout?.state !== 'EXPIRED' &&
                    row.checkout?.state !== 'FAILED')) &&
                row.checkOut > today);
        (isCurrent ? current : past).push(row);
    }
    current.sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    past.sort((a, b) => b.checkIn.localeCompare(a.checkIn));
    return { current, past };
}
