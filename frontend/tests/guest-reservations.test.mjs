import test from 'node:test';
import assert from 'node:assert/strict';
import { groupGuestReservations } from '../src/utils/guest-reservations.ts';

test('owned reservations retain their status and sort current and historical stays separately', () => {
    const rows = [
        { status: 'CONFIRMED', checkIn: '2027-01-02', checkOut: '2027-01-04' },
        { status: 'CANCELLED', checkIn: '2027-01-01', checkOut: '2027-01-03' },
        { status: 'PENDING_PAYMENT', checkIn: '2026-12-22', checkOut: '2026-12-24' },
        { status: 'CONFIRMED', checkIn: '2026-12-12', checkOut: '2026-12-15' },
        { status: 'CHECKED_IN', checkIn: '2026-12-11', checkOut: '2026-12-14' },
        { status: 'CHECKED_OUT', checkIn: '2026-12-08', checkOut: '2026-12-10' },
        { status: 'NO_SHOW', checkIn: '2026-12-10', checkOut: '2026-12-12' },
        {
            status: 'PENDING_PAYMENT',
            checkIn: '2026-12-28',
            checkOut: '2026-12-30',
            checkout: { state: 'EXPIRED' },
        },
    ];
    const originalOrder = rows.slice();
    assert.deepEqual(groupGuestReservations(rows, '2026-12-15'), {
        current: [rows[4], rows[2], rows[0]],
        past: [rows[1], rows[7], rows[3], rows[6], rows[5]],
    });
    assert.deepEqual(rows, originalOrder);
});
