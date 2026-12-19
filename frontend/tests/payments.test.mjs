import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
    parsePaymentBalance,
    parseOnlineReceipt,
    paymentsApi,
    paymentIntentStore,
} from '../src/services/payments.ts';
import { guestPaymentsApi } from '../src/services/guest-payment-api.ts';
import {
    paymentResultChannel,
    readPaymentResult,
    servePaymentResult,
} from '../src/services/payment-result-channel.ts';

test(
    'checkout result reads the matching tab and shares only the payment status',
    { timeout: 2000 },
    async (context) => {
        const attempt = randomUUID();
        const resultTab = paymentResultChannel(attempt);
        const otherTab = paymentResultChannel(randomUUID());
        let reads = 0;
        const stop = servePaymentResult(attempt, async () => {
            reads++;
            return { status: 'SUCCEEDED', requiresReview: false, amountVnd: '123' };
        });
        context.after(() => {
            stop();
            resultTab.close();
            otherTab.close();
        });
        const result = new Promise((resolve) => {
            resultTab.onmessage = (event) => resolve(event.data);
        });
        otherTab.postMessage('read-status');
        resultTab.postMessage({ status: 'SUCCEEDED' });
        resultTab.postMessage('read-status');
        const payload = await result;
        assert.equal(reads, 1);
        assert.deepEqual(payload, { status: 'SUCCEEDED', requiresReview: false });
        assert.deepEqual(readPaymentResult(payload), payload);
        assert.equal(readPaymentResult({ status: 'SUCCEEDED' }), null);
    },
);
const id = '4f396475-b31d-4f4c-b56f-9a45ef942213';
const operationId = 'aecc5cc7-a422-4f07-b7f0-8d83670ae051';
const staffId = '0bdedcb6-6869-44d6-87cd-4ce5be9c1675';
const intent = {
    kind: 'COLLECTION',
    body: {
        operationId,
        expectedVersion: 1,
        amountVnd: '500000',
        method: 'CASH',
        note: 'Fictional actual collection.',
        acknowledged: true,
    },
};
const data = {
    bookingId: id,
    bookingVersion: 2,
    currency: 'VND',
    agreementTotalVnd: '2000000',
    collectedVnd: '500000',
    refundedVnd: '0',
    netPaidVnd: '500000',
    outstandingVnd: '1500000',
    creditVnd: '0',
    canCollect: true,
    onlineAvailable: false,
    sandboxPaidVnd: '0',
    attempts: [],
    entries: [
        {
            id: operationId,
            operationId,
            staffUserId: staffId,
            kind: 'COLLECTION',
            method: 'CASH',
            amountVnd: '500000',
            externalReference: null,
            note: 'Fictional collection.',
            createdAt: '2026-12-11T10:00:00.000Z',
        },
    ],
};
test('payment projection checks exact ledger arithmetic and rejects duplicated or forged entries', () => {
    assert.equal(parsePaymentBalance({ data }, id).netPaidVnd, '500000');
    const posted = {
        ...data,
        serviceChargesVnd: '150000',
        totalVnd: '2150000',
        outstandingVnd: '1650000',
    };
    assert.equal(parsePaymentBalance({ data: posted }, id).outstandingVnd, '1650000');
    assert.throws(() => parsePaymentBalance({ data: { ...posted, totalVnd: '2000000' } }, id));
    for (const changed of [
        { ...data, netPaidVnd: '1' },
        { ...data, entries: [...data.entries, ...data.entries] },
        { ...data, collectedVnd: 500000 },
        { ...data, outstandingVnd: '1' },
    ])
        assert.throws(() => parsePaymentBalance({ data: changed }, id));
});
test('saved money requests survive reload and remain scoped to staff and booking', () => {
    const values = new Map();
    const storage = {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: (key) => values.delete(key),
    };
    paymentIntentStore(staffId, id, storage).save(intent);
    assert.deepEqual(paymentIntentStore(staffId, id, storage).read(), intent);
    assert.equal(paymentIntentStore(operationId, id, storage).read(), null);
    paymentIntentStore(staffId, id, storage).clear();
    assert.equal(values.size, 0);
});
test('uncertain payment writes are not automatically repeated and same-key retries validate receipts', async () => {
    const original = globalThis.fetch;
    const calls = [];
    try {
        globalThis.fetch = async (url, options) => {
            calls.push({ url, options });
            throw new Error('Offline');
        };
        await assert.rejects(paymentsApi.record('private', id, intent), { code: 'RESULT_UNKNOWN' });
        assert.equal(calls.length, 1);
        globalThis.fetch = async (url, options) => {
            calls.push({ url, options });
            return Response.json({
                data: {
                    bookingId: id,
                    entryId: operationId,
                    operationId,
                    kind: 'COLLECTION',
                    amountVnd: '500000',
                    bookingVersion: 2,
                },
            });
        };
        assert.equal(await paymentsApi.record('private', id, intent), operationId);
        assert.deepEqual(JSON.parse(calls[0].options.body), JSON.parse(calls[1].options.body));
        assert.equal(calls[1].options.cache, 'no-store');
        globalThis.fetch = async () =>
            Response.json({
                data: {
                    bookingId: id,
                    entryId: operationId,
                    operationId,
                    kind: 'COLLECTION',
                    amountVnd: '1',
                    bookingVersion: 2,
                },
            });
        await assert.rejects(paymentsApi.record('private', id, intent), { code: 'RESULT_UNKNOWN' });
    } finally {
        globalThis.fetch = original;
    }
});
test('sandbox redirects reject foreign domains, amounts and unsafe URL credentials', () => {
    const receipt = {
        attemptId: id,
        amountVnd: '1000000',
        expiresAt: '2030-12-11T12:00:00Z',
        sandbox: true,
        status: 'PENDING',
        paymentUrl: `https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?vnp_TxnRef=${id.replaceAll('-', '')}&vnp_Amount=100000000`,
    };
    assert.equal(parseOnlineReceipt({ data: receipt }).sandbox, true);
    for (const url of [
        receipt.paymentUrl.replace('sandbox.vnpayment.vn', 'untrusted.example'),
        receipt.paymentUrl.replace('100000000', '1'),
        receipt.paymentUrl.replace('https://', 'https://name:password@'),
    ])
        assert.throws(() => parseOnlineReceipt({ data: { ...receipt, paymentUrl: url } }));
});
test('guest payment reads use private Bearer capability and do not confuse sandbox funds with real collections', async () => {
    const original = globalThis.fetch;
    try {
        let captured;
        globalThis.fetch = async (_url, options) => {
            captured = options;
            return Response.json({
                data: {
                    bookingId: id,
                    bookingVersion: 1,
                    currency: 'VND',
                    totalVnd: '2000000',
                    netPaidVnd: '0',
                    sandboxPaidVnd: '2000000',
                    sandboxRemainingVnd: '0',
                    onlineAvailable: true,
                    canStart: false,
                    attempts: [
                        {
                            id: operationId,
                            status: 'SUCCEEDED',
                            amountVnd: '2000000',
                            expiresAt: '2030-12-11T12:00:00Z',
                            requiresReview: false,
                        },
                    ],
                },
            });
        };
        const summary = await guestPaymentsApi.summary(
            { bookingId: id, accessToken: 'private', expiresAt: '2030-12-11T12:00:00Z' },
            new AbortController().signal,
        );
        assert.equal(summary.netPaidVnd, '0');
        assert.equal(summary.sandboxPaidVnd, '2000000');
        assert.equal(captured.credentials, 'omit');
        assert.equal(captured.headers.Authorization, 'Bearer private');
        globalThis.fetch = async () =>
            Response.json({ code: 'BOOKING_ACCESS_DENIED' }, { status: 401 });
        await assert.rejects(
            guestPaymentsApi.summary(
                { bookingId: id, accessToken: 'private', expiresAt: '2030-12-11T12:00:00Z' },
                new AbortController().signal,
            ),
            { code: 'BOOKING_ACCESS_DENIED' },
        );
    } finally {
        globalThis.fetch = original;
    }
});
