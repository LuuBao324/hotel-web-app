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
    version: 1,
    roomTypeId: 1,
    assignedRoom: null,
    checkedInAt: null,
    checkedOutAt: null,
    noShowAt: null,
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
    agreements: [],
    hasMoreAgreements: false,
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
        await staffBookingsApi.list('private-access', { ...filters, needsRoom: true }, cursor);
        const queueUrl = new URL(calls[1].url, 'http://localhost');
        assert.equal(queueUrl.searchParams.get('needsRoom'), 'true');
        assert.equal(queueUrl.searchParams.get('cursor'), cursor);
        assert.equal(result.data[0].totalVnd, '2147483647');
        const url = new URL(calls[0].url, 'http://localhost');
        assert.equal(url.searchParams.get('cursor'), cursor);
        assert.equal(url.searchParams.get('arrivalTo'), filters.arrivalTo);
        assert.equal(url.searchParams.get('reference'), booking.reference);
        assert.equal(url.searchParams.has('needsRoom'), false);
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

test('cancellation preview and command use the explicit action, validate receipts and never replay an uncertain result', async () => {
    const original = globalThis.fetch;
    const calls = [];
    const preview = {
        bookingId: booking.id,
        reference: booking.reference,
        status: 'CONFIRMED',
        canCancel: true,
        unavailableReason: null,
        deadlineAt: detail.cancellationDeadlineAt,
        evaluatedAt: detail.createdAt,
        nightsToRelease: 1,
    };
    const receipt = {
        bookingId: booking.id,
        reference: booking.reference,
        status: 'CANCELLED',
        cancelledAt: '2026-12-08T00:00:00Z',
    };
    try {
        globalThis.fetch = async (url, options) => {
            calls.push({ url, ...options });
            return Response.json({
                data: url.endsWith('cancellation-preview') ? preview : receipt,
            });
        };
        assert.deepEqual(await staffBookingsApi.cancellationPreview('access', booking.id), preview);
        assert.deepEqual(
            await staffBookingsApi.cancel('access', booking.id, 'Guest requested cancellation'),
            receipt,
        );
        assert.equal(calls[0].method, 'GET');
        assert.equal(calls[1].url, `/api/v1/staff/bookings/${booking.id}/cancellation`);
        assert.equal(calls[1].method, 'POST');
        assert.equal(calls[1].headers['Content-Type'], 'application/json');
        assert.deepEqual(JSON.parse(calls[1].body), { reason: 'Guest requested cancellation' });
        assert.equal(calls[1].cache, 'no-store');
        let attempts = 0;
        globalThis.fetch = async () => {
            attempts++;
            throw Error('Connection lost after send');
        };
        await assert.rejects(staffBookingsApi.cancel('access', booking.id, 'Test'), {
            code: 'RESULT_UNKNOWN',
        });
        assert.equal(attempts, 1);
        globalThis.fetch = async () =>
            Response.json({ data: { ...receipt, bookingId: 'another-booking' } });
        await assert.rejects(staffBookingsApi.cancel('access', booking.id, 'Test'), {
            code: 'INVALID_RESPONSE',
        });
        globalThis.fetch = async () =>
            Response.json({ data: { ...preview, unavailableReason: 'DEADLINE_PASSED' } });
        await assert.rejects(staffBookingsApi.cancellationPreview('access', booking.id), {
            code: 'INVALID_RESPONSE',
        });
        globalThis.fetch = async () =>
            Response.json(
                { code: 'CANCELLATION_DEADLINE_PASSED', message: 'SQL details' },
                { status: 409 },
            );
        await assert.rejects(
            staffBookingsApi.cancel('access', booking.id, 'Test'),
            (error) =>
                error.code === 'CANCELLATION_DEADLINE_PASSED' && !error.message.includes('SQL'),
        );
    } finally {
        globalThis.fetch = original;
    }
});
