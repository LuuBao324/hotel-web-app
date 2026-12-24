import assert from 'node:assert/strict';
import { test } from 'node:test';
import { staffCalendarApi } from '../src/services/staff-calendar.ts';

const calendar = {
    room: { id: 7, name: 'Garden Room', version: 3 },
    start: '2027-01-10',
    end: '2027-01-11',
    days: [
        {
            date: '2027-01-10',
            pricePerNight: null,
            allotment: null,
            blocked: null,
            maintenanceBlocked: 0,
            stopSell: null,
            booked: 0,
            available: 0,
        },
    ],
};
const input = {
    start: calendar.start,
    end: calendar.end,
    expectedVersion: 3,
    pricePerNight: 750000,
    allotment: 5,
    blocked: 1,
    stopSell: false,
};
test('calendar transport preserves missing nights and sends the reviewed version and exclusive range', async () => {
    const original = globalThis.fetch;
    const calls = [];
    try {
        globalThis.fetch = async (url, options) => {
            calls.push({ url, ...options });
            return Response.json({ data: calendar });
        };
        assert.deepEqual(
            await staffCalendarApi.read('private-access', 7, input.start, input.end),
            calendar,
        );
        await staffCalendarApi.update('private-access', 7, input);
        assert.equal(
            calls[0].url,
            '/api/v1/staff/room-types/7/calendar?start=2027-01-10&end=2027-01-11',
        );
        assert.deepEqual(JSON.parse(calls[1].body), input);
        assert.equal(calls[1].headers.Authorization, 'Bearer private-access');
        assert.equal(calls[1].method, 'PUT');
        assert.equal(calls[1].cache, 'no-store');
    } finally {
        globalThis.fetch = original;
    }
});
test('calendar conflicts are intentional and failed saves are not automatically replayed', async () => {
    const original = globalThis.fetch;
    let count = 0;
    try {
        globalThis.fetch = async () => {
            count++;
            return Response.json(
                { code: 'INVENTORY_IN_USE', message: 'Raw SQL error' },
                { status: 409 },
            );
        };
        await assert.rejects(
            staffCalendarApi.update('access', 7, input),
            (error) => error.code === 'INVENTORY_IN_USE' && !error.message.includes('SQL'),
        );
        assert.equal(count, 1);
        globalThis.fetch = async () => {
            count++;
            throw Error('Network disconnected');
        };
        await assert.rejects(staffCalendarApi.update('access', 7, input), {
            code: 'RESULT_UNKNOWN',
        });
        assert.equal(count, 2);
        globalThis.fetch = async () =>
            Response.json({ data: { ...calendar, days: [{ ...calendar.days[0], booked: -1 }] } });
        await assert.rejects(staffCalendarApi.read('access', 7, input.start, input.end), {
            code: 'INVALID_RESPONSE',
        });
    } finally {
        globalThis.fetch = original;
    }
});
