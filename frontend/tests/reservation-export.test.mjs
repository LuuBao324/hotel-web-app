import test from 'node:test';
import assert from 'node:assert/strict';
import { collectReservationExport, reservationCsv } from '../src/utils/reservation-export.ts';

const booking = {
    id: 'one',
    reference: 'H-DEMO',
    checkIn: '2027-01-02',
    checkOut: '2027-01-03',
    roomNameSnapshot: '=HYPERLINK("bad"), Suite',
    guests: 2,
    status: 'CONFIRMED',
    totalVnd: '9007199254740993',
    guestName: 'Private guest name',
};

test('reservation CSV escapes spreadsheet formulas and preserves exact totals without guest names', () => {
    const csv = reservationCsv([booking]);
    assert.match(csv, /"'=HYPERLINK\(""bad""\), Suite"/);
    assert.match(csv, /"9007199254740993"\r\n$/);
    assert.ok(!csv.includes(booking.guestName));
});

test('export reads all matching pages and discards duplicates', async () => {
    const calls = [];
    const second = { ...booking, id: 'two' };
    const rows = await collectReservationExport(
        async (cursor) => {
            calls.push(cursor);
            return cursor
                ? { data: [booking, second], pagination: { nextCursor: null } }
                : { data: [booking], pagination: { nextCursor: 'after-one' } };
        },
        () => true,
    );
    assert.deepEqual(calls, [undefined, 'after-one']);
    assert.deepEqual(rows, [booking, second]);
});

test('export stops on permission loss and rejects a repeated cursor', async () => {
    let permitted = true;
    const nextPage = { data: [booking], pagination: { nextCursor: 'same' } };
    assert.equal(
        await collectReservationExport(
            async () => {
                permitted = false;
                return nextPage;
            },
            () => permitted,
        ),
        null,
    );
    await assert.rejects(
        collectReservationExport(
            async () => nextPage,
            () => true,
        ),
        /could not finish/,
    );
});
