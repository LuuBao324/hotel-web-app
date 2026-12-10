import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookingChangesApi } from '../src/services/booking-changes.ts';
import { isAgreementSnapshot } from '../src/services/booking-agreements.ts';

const id = '4f396475-b31d-4f4c-b56f-9a45ef942213';
const snapshot = {
    roomTypeId: 1,
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    guests: 2,
    roomName: 'Deluxe',
    nightlyRates: [
        { date: '2027-01-10', priceVnd: '1000000' },
        { date: '2027-01-11', priceVnd: '1200000' },
    ],
    totalVnd: '2200000',
    currency: 'VND',
    policy: { version: 'demo-v1', terms: 'Fictional accepted terms.' },
    cancellationDeadlineAt: '2027-01-09T11:00:00Z',
};
const quote = { bookingId: id, expectedVersion: 3, snapshot, quoteDigest: 'a'.repeat(64) };
const request = {
    operationId: 'e0b1a311-d09c-429c-8f3d-a15b0d916125',
    expectedVersion: 3,
    checkIn: snapshot.checkIn,
    checkOut: snapshot.checkOut,
    reviewedQuoteDigest: quote.quoteDigest,
    guestConfirmed: true,
    reason: 'Guest accepted the new agreement.',
};

test('accepted agreements require contiguous nights, whole VND sums and valid dates', () => {
    assert.equal(isAgreementSnapshot(snapshot), true);
    assert.equal(isAgreementSnapshot({ ...snapshot, totalVnd: '2199999' }), false);
    assert.equal(
        isAgreementSnapshot({
            ...snapshot,
            nightlyRates: [snapshot.nightlyRates[0], snapshot.nightlyRates[0]],
        }),
        false,
    );
    assert.equal(isAgreementSnapshot({ ...snapshot, checkIn: '2027-02-30' }), false);
    assert.equal(
        isAgreementSnapshot({
            ...snapshot,
            nightlyRates: [{ date: '2027-01-10', priceVnd: 1000000 }],
        }),
        false,
    );
});
test('quotes validate request identity and every accepted rate before display', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () => Response.json({ data: quote });
        assert.equal(
            (await bookingChangesApi.quote('private', id, snapshot.checkIn, snapshot.checkOut))
                .snapshot.totalVnd,
            '2200000',
        );
        for (const change of [
            { bookingId: 'wrong' },
            { expectedVersion: 0 },
            { quoteDigest: 'bad' },
            { snapshot: { ...snapshot, totalVnd: '1' } },
            { snapshot: { ...snapshot, checkIn: '2027-01-09' } },
        ]) {
            globalThis.fetch = async () => Response.json({ data: { ...quote, ...change } });
            await assert.rejects(
                bookingChangesApi.quote('private', id, snapshot.checkIn, snapshot.checkOut),
                { code: 'RESULT_UNKNOWN' },
            );
        }
    } finally {
        globalThis.fetch = original;
    }
});
test('date changes send explicit acceptance and the same reviewed digest without retrying uncertain writes', async () => {
    const original = globalThis.fetch;
    const calls = [];
    try {
        globalThis.fetch = async (url, options) => {
            calls.push({ url, ...options });
            return Response.json({
                data: {
                    bookingId: id,
                    operationId: request.operationId,
                    action: 'CHANGE_STAY',
                    version: 4,
                    agreementId: id,
                },
            });
        };
        await bookingChangesApi.apply('private', id, request);
        assert.deepEqual(JSON.parse(calls[0].body), request);
        assert.equal(calls[0].headers.Authorization, 'Bearer private');
        assert.equal(calls[0].cache, 'no-store');
        globalThis.fetch = async () => {
            calls.push({});
            throw new Error('lost acknowledgement');
        };
        await assert.rejects(bookingChangesApi.apply('private', id, request), {
            code: 'RESULT_UNKNOWN',
        });
        assert.equal(calls.length, 2);
    } finally {
        globalThis.fetch = original;
    }
});
test('changed quotes retain intentional errors and acknowledgements must match the saved operation', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () =>
            Response.json({ code: 'QUOTE_CHANGED', message: 'raw private SQL' }, { status: 409 });
        await assert.rejects(
            bookingChangesApi.apply('private', id, request),
            (error) => error.code === 'QUOTE_CHANGED' && !error.message.includes('SQL'),
        );
        globalThis.fetch = async () => new Response('expired', { status: 401 });
        await assert.rejects(bookingChangesApi.apply('private', id, request), { status: 401 });
        globalThis.fetch = async () =>
            Response.json({
                data: {
                    bookingId: id,
                    operationId: request.operationId,
                    action: 'CHANGE_STAY',
                    version: 3,
                    agreementId: id,
                },
            });
        await assert.rejects(bookingChangesApi.apply('private', id, request), {
            code: 'RESULT_UNKNOWN',
        });
    } finally {
        globalThis.fetch = original;
    }
});
