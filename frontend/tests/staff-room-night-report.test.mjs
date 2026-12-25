import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getRoomNightReport, roomNightCsv } from '../src/services/staff-room-night-report.ts';

test('room-night report validates the returned range and exports aggregate rows only', async () => {
    const original = globalThis.fetch;
    const start = '2027-01-03';
    const end = '2027-01-04';
    const day = {
        date: start,
        reserved: 3,
        held: 1,
        available: 7,
        openTypes: 2,
        guestName: 'Fictional Guest',
    };
    try {
        globalThis.fetch = async (_url, options) => {
            assert.equal(options.headers.Authorization, 'Bearer staff');
            return Response.json({ data: { start, end, days: [day] } });
        };
        const signal = new AbortController().signal;
        const report = await getRoomNightReport('staff', start, end, signal);
        assert.match(roomNightCsv(report), /2027-01-03,3,1,7,2/);
        assert.doesNotMatch(roomNightCsv(report), /Guest/);
        globalThis.fetch = async () =>
            Response.json({ data: { start, end, days: [{ ...day, date: end }] } });
        await assert.rejects(getRoomNightReport('staff', start, end, signal), /incomplete report/);
    } finally {
        globalThis.fetch = original;
    }
});
