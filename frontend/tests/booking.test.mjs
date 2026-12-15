import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { BookingRequestError, submitBooking } from '../src/services/bookings.ts';
import {
    readSavedBooking,
    saveBooking,
    clearSavedBooking,
    discardCheckout,
    readCheckoutReturn,
} from '../src/services/booking-attempt.ts';

const originalFetch = globalThis.fetch;
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'sessionStorage', originalStorage);
    else delete globalThis.sessionStorage;
});

const attempt = {
    key: 'b82ec269-9ac1-45d8-bcc1-ef74c3577777',
    roomName: 'Test Room',
    policy: {
        version: 'demo-v1',
        terms: 'Fictional terms',
        cancellationDeadlineAt: '2027-01-01T11:00:00Z',
    },
    input: {
        roomTypeId: 1,
        checkIn: '2027-01-02',
        checkOut: '2027-01-04',
        guests: 2,
        guest: { name: 'Fictional Guest', email: 'guest@example.test', phone: '+84000000000' },
        reviewedTotalVnd: '2200000',
        reviewedPolicyVersion: 'demo-v1',
    },
};
const receipt = {
    bookingId: 'test-booking',
    reference: 'TEST-REFERENCE',
    status: 'CONFIRMED',
    totalVnd: '2200000',
    currency: 'VND',
};
const summary = {
    roomTypeId: 1,
    roomName: 'Test Room',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    guests: 2,
};

test('online checkout stores a pending receipt and accepts only the sandbox redirect', async () => {
    storage();
    const checkout = {
        ...receipt,
        status: 'PENDING_PAYMENT',
        attemptId: attempt.key,
        expiresAt: '2027-01-01T11:15:00Z',
        paymentUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?test=1',
    };
    const input = { ...attempt.input, paymentChoice: 'ONLINE_SANDBOX' };
    globalThis.fetch = async () => Response.json({ data: checkout }, { status: 201 });
    const response = await submitBooking(input, attempt.key);
    assert.deepEqual(response, checkout);
    saveBooking({ status: 'checkout', receipt: response, summary });
    assert.deepEqual(readSavedBooking(), { status: 'checkout', receipt: checkout, summary });
    globalThis.fetch = async () =>
        Response.json(
            {
                data: {
                    ...checkout,
                    paymentUrl: 'https://sandbox.vnpayment.vn.example.test/paymentv2/vpcpay.html',
                },
            },
            { status: 201 },
        );
    await assert.rejects(submitBooking(input, attempt.key), { code: 'RESULT_UNKNOWN' });
});

test('payment return reads and discards only the checkout that matches its attempt', () => {
    const records = Object.create(null);
    Object.defineProperty(globalThis, 'sessionStorage', {
        configurable: true,
        value: Object.defineProperties(records, {
            getItem: { value: (key) => records[key] ?? null },
            setItem: {
                value: (key, value) => {
                    records[key] = value;
                },
            },
            removeItem: {
                value: (key) => {
                    delete records[key];
                },
            },
        }),
    });
    const checkout = {
        ...receipt,
        status: 'PENDING_PAYMENT',
        attemptId: attempt.key,
        expiresAt: '2027-01-01T11:15:00Z',
        paymentUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?test=1',
    };
    saveBooking({ status: 'pending', attempt });
    saveBooking({ status: 'checkout', receipt: checkout, summary }, 'guest-one');
    assert.deepEqual(readCheckoutReturn(attempt.key), { owned: true, receipt: checkout, summary });
    assert.equal(readCheckoutReturn('unknown'), null);
    discardCheckout('unknown');
    assert.equal(readSavedBooking('guest-one').status, 'checkout');
    discardCheckout(attempt.key);
    assert.equal(readSavedBooking('guest-one'), null);
    assert.deepEqual(readSavedBooking(), { status: 'pending', attempt });
});

function storage() {
    const data = new Map();
    Object.defineProperty(globalThis, 'sessionStorage', {
        configurable: true,
        value: {
            getItem: (key) => data.get(key) ?? null,
            setItem: (key, value) => data.set(key, value),
            removeItem: (key) => data.delete(key),
        },
    });
    return data;
}

test('uncertain submission survives reload and retries the original key and payload', async () => {
    storage();
    saveBooking({ status: 'pending', attempt });
    const calls = [];
    globalThis.fetch = async (_url, options) => {
        calls.push({ key: options.headers['Idempotency-Key'], body: options.body });
        if (calls.length === 1) throw new TypeError('Connection lost after commit');
        return Response.json({ data: receipt }, { status: 201 });
    };
    await assert.rejects(
        submitBooking(attempt.input, attempt.key),
        (error) => error instanceof BookingRequestError && !error.definitive,
    );
    const recovered = readSavedBooking();
    assert.equal(recovered.status, 'pending');
    assert.deepEqual(await submitBooking(recovered.attempt.input, recovered.attempt.key), receipt);
    assert.deepEqual(calls[0], calls[1]);
    saveBooking({ status: 'confirmed', receipt, summary });
    assert.deepEqual(readSavedBooking(), { status: 'confirmed', receipt, summary });
    assert.equal(JSON.stringify(readSavedBooking()).includes('guest@example.test'), false);
    clearSavedBooking();
    assert.equal(readSavedBooking(), null);
});

test('price and availability conflicts permit a new review; server failures remain uncertain', async () => {
    for (const code of [
        'PRICE_CHANGED',
        'POLICY_CHANGED',
        'ROOM_UNAVAILABLE',
        'VALIDATION_ERROR',
    ]) {
        globalThis.fetch = async () =>
            Response.json({ code }, { status: code === 'VALIDATION_ERROR' ? 422 : 409 });
        await assert.rejects(
            submitBooking(attempt.input, attempt.key),
            (error) => error.code === code && error.definitive,
        );
    }
    globalThis.fetch = async () => Response.json({ code: 'INTERNAL_ERROR' }, { status: 500 });
    await assert.rejects(submitBooking(attempt.input, attempt.key), (error) => !error.definitive);
    globalThis.fetch = async () => Response.json({ code: 'IDEMPOTENCY_CONFLICT' }, { status: 409 });
    await assert.rejects(submitBooking(attempt.input, attempt.key), (error) => !error.definitive);
});

test('malformed success cannot discard a pending request', async () => {
    globalThis.fetch = async () =>
        Response.json({ data: { ...receipt, totalVnd: 2200000 } }, { status: 201 });
    await assert.rejects(
        submitBooking(attempt.input, attempt.key),
        (error) => error.code === 'RESULT_UNKNOWN' && !error.definitive,
    );
});

test('corrupted saved state blocks a replacement request rather than losing the original key', () => {
    const data = storage();
    saveBooking({ status: 'pending', attempt });
    const key = [...data.keys()][0];
    data.set(key, JSON.stringify({ status: 'pending', attempt: { ...attempt, key: 'invalid' } }));
    assert.throws(() => readSavedBooking());
    assert.ok(data.has(key));
});

test('a pending request remains recoverable after the stay date has passed', () => {
    storage();
    const expired = {
        ...attempt,
        input: { ...attempt.input, checkIn: '2020-01-02', checkOut: '2020-01-04' },
    };
    saveBooking({ status: 'pending', attempt: expired });
    assert.deepEqual(readSavedBooking(), { status: 'pending', attempt: expired });
});

test('invalid calendar dates in saved state cannot crash the review view', () => {
    storage();
    saveBooking({
        status: 'pending',
        attempt: { ...attempt, input: { ...attempt.input, checkIn: '2027-02-30' } },
    });
    assert.throws(() => readSavedBooking());
});

test('a mixed selection and its key survive reload together', () => {
    storage();
    const { roomTypeId, ...details } = attempt.input;
    const mixed = {
        ...attempt,
        roomName: 'Two rooms',
        input: {
            ...details,
            guests: 5,
            rooms: [
                { roomTypeId, quantity: 1, guests: 2 },
                { roomTypeId: 2, quantity: 1, guests: 3 },
            ],
        },
    };
    saveBooking({ status: 'pending', attempt: mixed });
    assert.deepEqual(readSavedBooking(), { status: 'pending', attempt: mixed });
    saveBooking({ status: 'confirmed', receipt, summary: { ...summary, roomTypeId: null } });
    assert.equal(readSavedBooking().summary.roomTypeId, null);
});
