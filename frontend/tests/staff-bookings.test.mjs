import assert from 'node:assert/strict';
import { test } from 'node:test';
import { staffBookingsApi } from '../src/services/staff-bookings.ts';

const booking = {
    id: '4f396475-b31d-4f4c-b56f-9a45ef942213',
    reference: 'H-704E7DF3DF3D46159675784D',
    status: 'CONFIRMED',
    checkIn: '2027-01-10',
    checkOut: '2027-01-11',
    guests: 2,
    guestName: 'Fictional Guest',
    roomNameSnapshot: 'Accepted Garden Room',
    totalVnd: '2147483647',
    currency: 'VND',
};
const filters = {
    arrivalFrom: '2027-01-10',
    arrivalTo: '2027-01-12',
    status: 'CONFIRMED',
    reference: booking.reference,
};
const detail = {
    ...booking,
    guestEmail: 'fictional@example.test',
    guestPhone: '+84000000000',
    roomSubtotalVnd: booking.totalVnd,
    policySnapshot: { version: 'fictional-v1', terms: 'Fictional accepted policy.' },
    cancellationDeadlineAt: '2027-01-09T11:00:00Z',
    createdAt: '2026-12-07T00:00:00Z',
    cancelledAt: null,
    nights: [{ date: '2027-01-10', priceVnd: 2147483647, releasedAt: null }],
    events: [
        {
            eventType: 'CREATED',
            previousStatus: null,
            newStatus: 'CONFIRMED',
            reason: null,
            createdAt: '2026-12-07T00:00:00Z',
        },
    ],
    hasMoreEvents: false,
};
test('staff booking reads send bounded applied filters, a cursor and the private bearer header', async () => {
    const original = globalThis.fetch;
    const calls = [];
    const cursor = `${booking.checkIn}_${booking.id}`;
    try {
        globalThis.fetch = async (url, options) => {
            calls.push({ url, ...options });
            return Response.json({ data: [booking], pagination: { nextCursor: cursor } });
        };
        const result = await staffBookingsApi.list('private-access', filters, cursor);
        assert.equal(result.data[0].totalVnd, '2147483647');
        const url = new URL(calls[0].url, 'http://localhost');
        assert.equal(url.searchParams.get('cursor'), cursor);
        assert.equal(url.searchParams.get('arrivalTo'), filters.arrivalTo);
        assert.equal(url.searchParams.get('reference'), booking.reference);
        assert.equal(url.searchParams.get('limit'), '20');
        assert.equal(calls[0].headers.Authorization, 'Bearer private-access');
        assert.equal(calls[0].cache, 'no-store');
        assert.equal(calls[0].body, undefined);
        globalThis.fetch = async () => Response.json({ data: detail });
        assert.deepEqual(await staffBookingsApi.detail('private-access', booking.id), detail);
    } finally {
        globalThis.fetch = original;
    }
});
test('booking reads reject malformed private data and preserve authorization errors for session handling', async () => {
    const original = globalThis.fetch;
    try {
        for (const change of [
            { totalVnd: 123 },
            { policySnapshot: 'untrusted' },
            { nights: [{ date: '2027-01-10', priceVnd: -1, releasedAt: null }] },
            { guestEmail: null },
        ]) {
            globalThis.fetch = async () => Response.json({ data: { ...detail, ...change } });
            await assert.rejects(staffBookingsApi.detail('access', booking.id), {
                code: 'INVALID_RESPONSE',
            });
        }
        globalThis.fetch = async () =>
            Response.json(
                { code: 'INVALID_CREDENTIALS', message: 'Raw database text' },
                { status: 401 },
            );
        await assert.rejects(
            staffBookingsApi.list('expired', filters),
            (error) => error.status === 401 && !error.message.includes('database'),
        );
        globalThis.fetch = async () =>
            Response.json({ code: 'BOOKING_NOT_FOUND', message: 'Raw SQL' }, { status: 404 });
        await assert.rejects(
            staffBookingsApi.detail('access', booking.id),
            (error) => error.code === 'BOOKING_NOT_FOUND' && !error.message.includes('SQL'),
        );
        globalThis.fetch = async () => {
            throw Error('Network failure');
        };
        await assert.rejects(staffBookingsApi.list('access', filters), { code: 'NETWORK_ERROR' });
    } finally {
        globalThis.fetch = original;
    }
});
