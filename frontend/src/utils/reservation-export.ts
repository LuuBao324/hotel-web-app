import type { StaffBooking } from '../services/staff-bookings.ts';

type Page = { data: StaffBooking[]; pagination: { nextCursor: string | null } };

export async function collectReservationExport(
    readPage: (cursor?: string) => Promise<Page>,
    canContinue: () => boolean,
): Promise<StaffBooking[] | null> {
    const rows = new Map<string, StaffBooking>();
    const cursors = new Set<string>();
    let cursor: string | undefined;

    do {
        if (!canContinue()) return null;
        const page = await readPage(cursor);
        if (!canContinue()) return null;
        for (const row of page.data) rows.set(row.id, row);
        cursor = page.pagination.nextCursor ?? undefined;
        if (cursor) {
            if (cursors.has(cursor)) throw new Error('Export could not finish. Please try again.');
            cursors.add(cursor);
        }
    } while (cursor);

    return [...rows.values()];
}

function csvCell(value: string | number): string {
    const text = String(value);
    const safe = /^[\t\r\n]|^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
}

export function reservationCsv(rows: StaffBooking[]): string {
    const headings = [
        'Reference',
        'Check-in',
        'Check-out',
        'Room',
        'Guests',
        'Status',
        'Total VND',
    ];
    const values = rows.map((row) => [
        row.reference,
        row.checkIn,
        row.checkOut,
        row.roomNameSnapshot,
        row.guests,
        row.status,
        row.totalVnd,
    ]);
    return [headings, ...values].map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
