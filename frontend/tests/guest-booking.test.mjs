import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
    guestBookingApi,
    GuestBookingApiError,
    guestManagementAvailability,
} from '../src/services/guest-booking-api.ts';
import { createGuestBookingSession } from '../src/services/guest-booking-session.ts';
import {
    captureVerificationLocation,
    parseVerificationFragment,
    takeVerificationLink,
} from '../src/services/guest-verification-link.ts';

const id = '27eed126-b30c-482a-90e0-ec17d8b0d6f6';
const verification = 'bv1_' + 'a'.repeat(43);
const access = {
    bookingId: id,
    accessToken: 'bm1_' + 'b'.repeat(43),
    expiresAt: '2027-01-01T00:15:00.000Z',
};
const booking = {
    id,
    reference: 'H-' + 'A'.repeat(24),
    status: 'CONFIRMED',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    guests: 2,
    guest: { name: 'Fictional Guest', email: 'guest@example.test', phone: '+84000000000' },
    room: { name: 'Standard Room' },
    nightlyRates: [
        { date: '2027-01-02', priceVnd: '1000000' },
        { date: '2027-01-03', priceVnd: '1200000' },
    ],
    roomSubtotalVnd: '2200000',
    totalVnd: '2200000',
    currency: 'VND',
    policy: { version: 'test-v1', terms: 'Fictional accepted terms.' },
    cancellationDeadlineAt: '2027-01-01T11:00:00.000Z',
    createdAt: '2026-12-09T00:00:00.000Z',
    cancelledAt: null,
};
const preview = {
    bookingId: id,
    reference: booking.reference,
    status: 'CONFIRMED',
    canCancel: true,
    unavailableReason: null,
    deadlineAt: booking.cancellationDeadlineAt,
    evaluatedAt: '2027-01-01T00:00:00.000Z',
    nightsToRelease: 2,
};
const receipt = {
    bookingId: id,
    reference: booking.reference,
    status: 'CANCELLED',
    cancelledAt: '2027-01-01T00:01:00.000Z',
};
const originalFetch = globalThis.fetch;
afterEach(() => {
    globalThis.fetch = originalFetch;
    takeVerificationLink();
});
test('private booking details validate guest service amounts and charge states', async () => {
    const service = {
        id,
        name: 'Breakfast',
        date: booking.checkIn,
        quantity: 2,
        status: 'FULFILLED',
        amountVnd: '150000',
        chargeStatus: 'POSTED',
    };
    const signal = new AbortController().signal;
    globalThis.fetch = async () => Response.json({ data: { ...booking, services: [service] } });
    assert.deepEqual((await guestBookingApi.detail(access, signal)).services, [service]);
    for (const changes of [{ amountVnd: '1.50' }, { chargeStatus: 'PAID' }]) {
        globalThis.fetch = async () =>
            Response.json({ data: { ...booking, services: [{ ...service, ...changes }] } });
        await assert.rejects(
            guestBookingApi.detail(access, signal),
            (error) => error.code === 'INVALID_RESPONSE',
        );
    }
});
function deferred() {
    let resolve;
    const promise = new Promise((done) => {
        resolve = done;
    });
    return { promise, resolve };
}
function harness() {
    let current = structuredClone(booking);
    const calls = { exchange: 0, detail: 0, preview: 0, cancel: 0, request: [] };
    const controls = {
        exchangeGate: null,
        detailGate: null,
        cancelUnknown: false,
        committed: false,
        denied: false,
    };
    const api = {
        async request(reference, email) {
            calls.request.push({ reference, email });
        },
        async exchange() {
            calls.exchange++;
            if (controls.exchangeGate) await controls.exchangeGate.promise;
            return access;
        },
        async detail() {
            calls.detail++;
            if (controls.detailGate) await controls.detailGate.promise;
            if (controls.denied)
                throw new GuestBookingApiError(401, 'BOOKING_ACCESS_DENIED', 'Access ended.');
            return structuredClone(current);
        },
        async preview() {
            calls.preview++;
            return structuredClone(preview);
        },
        async cancel() {
            calls.cancel++;
            if (controls.committed)
                current = { ...current, status: 'CANCELLED', cancelledAt: receipt.cancelledAt };
            if (controls.cancelUnknown)
                throw new GuestBookingApiError(0, 'NETWORK_ERROR', 'Unknown result.');
            return receipt;
        },
    };
    const session = createGuestBookingSession(api);
    return { session, controls, calls };
}

test('verification credentials are removed from URL and router history, then consumed from memory once', () => {
    let state = {
        back: '/rooms/1',
        current: `/manage-booking#verification=${verification}`,
        forward: null,
    };
    let target;
    captureVerificationLocation(
        { pathname: '/manage-booking', hash: `#verification=${verification}`, search: '' },
        {
            get state() {
                return state;
            },
            replaceState(next, _title, path) {
                state = next;
                target = path;
            },
        },
    );
    assert.equal(target, '/manage-booking');
    assert.ok(!JSON.stringify(state).includes(verification));
    assert.deepEqual(takeVerificationLink(), { token: verification, invalid: false });
    assert.deepEqual(takeVerificationLink(), { token: null, invalid: false });
});
test('ambiguous fragments, query credentials and failed history cleanup cannot establish access', () => {
    assert.equal(
        parseVerificationFragment(`#verification=${verification}&verification=${verification}`)
            .invalid,
        true,
    );
    assert.equal(parseVerificationFragment('#verification=malformed').invalid, true);
    captureVerificationLocation(
        {
            pathname: '/manage-booking',
            hash: `#verification=${verification}`,
            search: '?token=fictional',
        },
        { state: null, replaceState() {} },
    );
    assert.deepEqual(takeVerificationLink(), { token: null, invalid: true });
    captureVerificationLocation(
        { pathname: '/manage-booking', hash: `#verification=${verification}`, search: '' },
        {
            state: null,
            replaceState() {
                throw new Error('Unavailable history');
            },
        },
    );
    assert.deepEqual(takeVerificationLink(), { token: null, invalid: true });
});

test('the accessible skip link is not interpreted as a verification credential', () => {
    let calls = 0;
    captureVerificationLocation(
        { pathname: '/manage-booking', hash: '#main-content', search: '' },
        {
            state: null,
            replaceState() {
                calls++;
            },
        },
    );
    assert.equal(calls, 0);
    assert.deepEqual(takeVerificationLink(), { token: null, invalid: false });
});
test('a link does not auto-exchange, and concurrent clicks exchange it only once', async () => {
    const { session, controls, calls } = harness();
    const gate = deferred();
    controls.exchangeGate = gate;
    session.setLink(verification);
    assert.equal(calls.exchange, 0);
    assert.equal(session.state.hasLink, true);
    assert.ok(!JSON.stringify(session.state).includes(verification));
    const pending = session.verify();
    await session.verify();
    assert.equal(calls.exchange, 1);
    gate.resolve();
    await pending;
    assert.equal(session.state.verified, true);
    assert.equal(session.state.booking.id, id);
    assert.ok(!JSON.stringify(session.state).includes(access.accessToken));
    await session.verify();
    assert.equal(calls.exchange, 1);
});
test('forgetting during exchange prevents late credentials and private data from returning', async () => {
    const { session, controls, calls } = harness();
    const gate = deferred();
    controls.exchangeGate = gate;
    session.setLink(verification);
    const pending = session.verify();
    session.forget();
    gate.resolve();
    await pending;
    assert.equal(calls.detail, 0);
    assert.equal(session.state.verified, false);
    assert.equal(session.state.booking, null);
});
test('forgetting during a read clears private data and prevents the next request', async () => {
    const { session, controls, calls } = harness();
    const gate = deferred();
    controls.detailGate = gate;
    session.setLink(verification);
    const pending = session.verify();
    await Promise.resolve();
    session.forget();
    gate.resolve();
    await pending;
    assert.equal(session.state.booking, null);
    assert.equal(calls.preview, 0);
});
test('cancellation needs explicit review and an uncertain result blocks another POST until a safe read', async () => {
    const { session, controls, calls } = harness();
    session.setLink(verification);
    await session.verify();
    await session.cancel();
    assert.equal(calls.cancel, 0);
    await session.reviewCancellation();
    controls.cancelUnknown = true;
    controls.committed = true;
    await session.cancel();
    assert.equal(session.state.cancellationUncertain, true);
    assert.equal(session.state.booking.status, 'CONFIRMED');
    await session.cancel();
    assert.equal(calls.cancel, 1);
    await session.reload();
    assert.equal(session.state.booking.status, 'CANCELLED');
    assert.equal(session.state.cancellationUncertain, false);
    assert.equal(calls.cancel, 1);
});
test('revoked access clears guest details; a disposed page cannot establish another session', async () => {
    const { session, controls } = harness();
    session.setLink(verification);
    await session.verify();
    controls.denied = true;
    await session.reload();
    assert.equal(session.state.verified, false);
    assert.equal(session.state.booking, null);
    assert.equal(session.state.preview, null);
    session.dispose();
    session.setLink(verification);
    await session.verify();
    assert.equal(session.state.hasLink, false);
});
test('lookup normalization stores no guest email in the shared session state', async () => {
    const { session, calls } = harness();
    await session.request(' h-' + 'a'.repeat(24) + ' ', ' GUEST@EXAMPLE.TEST ');
    assert.deepEqual(calls.request, [
        { reference: booking.reference, email: 'guest@example.test' },
    ]);
    assert.ok(!JSON.stringify(session.state).includes('guest@example.test'));
});
test('guest HTTP transport uses only headers for access and never sends cookies or referrers', async () => {
    const calls = [];
    globalThis.fetch = async (path, options) => {
        calls.push({ path, options });
        return Response.json({ data: booking });
    };
    await guestBookingApi.detail(access, new AbortController().signal);
    assert.equal(calls[0].options.credentials, 'omit');
    assert.equal(calls[0].options.cache, 'no-store');
    assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
    assert.equal(calls[0].options.headers.Authorization, `Bearer ${access.accessToken}`);
    assert.ok(!calls[0].path.includes(access.accessToken));
});
test('invalid, cross-booking or inconsistent financial responses never render an accepted booking', async () => {
    for (const data of [
        { ...booking, id: '681d217c-900c-47b8-9de9-18153442dd47' },
        { ...booking, totalVnd: '999' },
        { ...booking, nightlyRates: [{ date: '2027-01-03', priceVnd: '2200000' }] },
        { ...booking, status: 'CANCELLED', cancelledAt: null },
    ]) {
        globalThis.fetch = async () => Response.json({ data });
        await assert.rejects(
            guestBookingApi.detail(access, new AbortController().signal),
            (error) => error instanceof GuestBookingApiError && error.code === 'INVALID_RESPONSE',
        );
    }
});

test('booking responses are projected to the guest contract before entering reactive view state', async () => {
    globalThis.fetch = async () =>
        Response.json({
            data: {
                ...booking,
                accessToken: 'unexpected-secret-field',
                staffNote: 'private',
                guest: { ...booking.guest, token: 'unexpected-secret-field' },
            },
        });
    const result = await guestBookingApi.detail(access, new AbortController().signal);
    assert.deepEqual(result, { ...booking, services: [] });
    assert.ok(!JSON.stringify(result).includes('unexpected-secret-field'));
});
test('foreign cancellation receipts and malformed capability metadata are rejected', async () => {
    globalThis.fetch = async () =>
        Response.json({ data: { ...receipt, bookingId: '681d217c-900c-47b8-9de9-18153442dd47' } });
    await assert.rejects(guestBookingApi.cancel(access, new AbortController().signal));
    globalThis.fetch = async () => Response.json({ data: { enabled: 'true' } });
    await assert.rejects(guestManagementAvailability(new AbortController().signal));
});

test('even an unreadable 401 response ends private booking access', async () => {
    globalThis.fetch = async () => new Response('Unavailable identity response', { status: 401 });
    await assert.rejects(
        guestBookingApi.detail(access, new AbortController().signal),
        (error) => error instanceof GuestBookingApiError && error.status === 401,
    );
});

test('a deadline rejection preserves the policy message and still requires a status read before another attempt', async () => {
    globalThis.fetch = async (path) => {
        if (path.endsWith('/verification-exchanges'))
            return Response.json({ data: { ...access, tokenType: 'Bearer' } });
        if (path.endsWith('/cancellation-preview')) return Response.json({ data: preview });
        if (path.endsWith('/cancellation'))
            return Response.json(
                { code: 'CANCELLATION_DEADLINE_PASSED', message: 'Deadline passed.' },
                { status: 409 },
            );
        return Response.json({ data: booking });
    };
    const session = createGuestBookingSession(guestBookingApi);
    session.setLink(verification);
    await session.verify();
    await session.reviewCancellation();
    await session.cancel();
    assert.match(session.state.message, /deadline has passed/);
    assert.equal(session.state.cancellationUncertain, true);
    assert.equal(session.state.confirming, false);
});
