import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import { hash } from 'argon2';
import type { TestContext } from 'node:test';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPaymentsService } from '../../src/modules/payments/payments.service.js';
import { createOnlinePaymentsService } from '../../src/modules/payments/online-payments.service.js';
import { createPaymentsRouter } from '../../src/modules/payments/payments.routes.js';
import {
    vnpaySignature,
    verifyVnpayQuery,
    vnpayPaymentUrl,
} from '../../src/modules/payments/vnpay.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import type { PaymentInput } from '../../src/modules/payments/payments.schemas.js';

export async function runPaymentChecks(context: TestContext, db: PrismaClient, baseUrl: string) {
    const secret = process.env.STAFF_JWT_SECRET;
    assert.ok(secret);
    const password = 'Fictional-payment-test-password';
    const passwordHash = await hash(password);
    const admin = await db.staffUser.create({
        data: {
            normalizedEmail: `finance-${randomUUID()}@example.test`,
            passwordHash,
            role: 'ADMIN',
        },
    });
    const reception = await db.staffUser.create({
        data: {
            normalizedEmail: `finance-${randomUUID()}@example.test`,
            passwordHash,
            role: 'RECEPTIONIST',
        },
    });
    const identity = createIdentityService(db, secret);
    const adminToken = (
        await identity.login({ email: admin.normalizedEmail, password }, 'finance-checks')
    ).accessToken;
    const token = (
        await identity.login({ email: reception.normalizedEmail, password }, 'finance-checks')
    ).accessToken;
    const type = await db.roomType.create({
        data: {
            slug: `finance-${randomUUID()}`,
            name: 'Fictional Finance Room',
            description: 'Isolated test.',
            pricePerNight: 1000000,
            maxGuests: 2,
        },
    });
    async function fixture() {
        const booking = await db.booking.create({
            data: {
                reference: `H-${randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase()}`,
                roomTypeId: type.id,
                checkIn: new Date('2030-12-10'),
                checkOut: new Date('2030-12-12'),
                guests: 1,
                guestName: 'Fictional Finance Guest',
                guestEmail: 'finance@example.test',
                guestPhone: '+84000000000',
                roomNameSnapshot: type.name,
                roomSubtotalVnd: 2000000n,
                totalVnd: 2000000n,
                policySnapshot: { version: 'test', terms: 'Fictional test only.' },
                cancellationDeadlineAt: new Date('2030-12-09'),
            },
        });
        const management = `bm1_${randomBytes(32).toString('base64url')}`;
        await db.bookingAccessGrant.create({
            data: {
                bookingId: booking.id,
                kind: 'MANAGEMENT',
                tokenHash: createHash('sha256').update(management).digest('hex'),
                expiresAt: new Date(Date.now() + 600000),
            },
        });
        return { booking, management };
    }
    const payments = createPaymentsService(db);
    function input(amountVnd = '500000', expectedVersion = 1): PaymentInput {
        return {
            operationId: randomUUID(),
            amountVnd,
            expectedVersion,
            method: 'CASH',
            note: 'Actual fictional funds confirmed.',
            acknowledged: true,
        };
    }
    const config = {
        merchantCode: 'TESTCODE',
        secret: randomBytes(32).toString('hex'),
        returnUrl: 'http://127.0.0.1:5173/api/v1/payments/vnpay/return',
    };
    const online = createOnlinePaymentsService(db, config);
    assert.equal(
        vnpaySignature({ vnp_OrderInfo: 'Room & suite', vnp_Amount: '100000000' }, config.secret),
        createHmac('sha512', config.secret)
            .update('vnp_Amount=100000000&vnp_OrderInfo=Room+%26+suite')
            .digest('hex'),
    );
    function callback(attemptId: string, amountVnd = '2000000', transaction = '123456789') {
        const values: Record<string, string> = {
            vnp_TxnRef: attemptId.replaceAll('-', ''),
            vnp_Amount: (BigInt(amountVnd) * 100n).toString(),
            vnp_TmnCode: config.merchantCode,
            vnp_ResponseCode: '00',
            vnp_TransactionStatus: '00',
            vnp_TransactionNo: transaction,
        };
        return { ...values, vnp_SecureHash: vnpaySignature(values, config.secret) };
    }
    const post = (
        id: string,
        body: unknown,
        access = token,
        suffix = 'payments',
        origin = 'http://127.0.0.1:5173',
    ) =>
        fetch(`${baseUrl}/api/v1/staff/bookings/${id}/${suffix}`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${access}`,
                Origin: origin,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        });
    await context.test(
        'staff collection, partial balances, replay and immutable ledger',
        async () => {
            const { booking } = await fixture();
            const request = input();
            const first = await payments.record(booking.id, request, 'COLLECTION', reception.id);
            assert.equal(first.bookingVersion, 2);
            assert.deepEqual(
                await payments.record(booking.id, request, 'COLLECTION', reception.id),
                first,
            );
            const balance = await payments.read(booking.id);
            assert.equal(balance.netPaidVnd, '500000');
            assert.equal(balance.outstandingVnd, '1500000');
            assert.equal(balance.entries.length, 1);
            await assert.rejects(
                payments.record(
                    booking.id,
                    { ...request, amountVnd: '400000' },
                    'COLLECTION',
                    reception.id,
                ),
                { code: 'IDEMPOTENCY_CONFLICT' },
            );
            await assert.rejects(
                db.bookingPayment.update({
                    where: { id: first.entryId },
                    data: { note: 'Tamper' },
                }),
            );
            await assert.rejects(db.bookingPayment.delete({ where: { id: first.entryId } }));
            assert.equal(
                (await db.booking.findUniqueOrThrow({ where: { id: booking.id } })).status,
                'CONFIRMED',
            );
        },
    );
    await context.test(
        'concurrent collections cannot exceed the booking balance and rejected writes rollback',
        async () => {
            const { booking } = await fixture();
            const results = await Promise.allSettled([
                payments.record(booking.id, input('1500000'), 'COLLECTION', admin.id),
                payments.record(booking.id, input('1500000'), 'COLLECTION', reception.id),
            ]);
            assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
            assert.equal((await payments.read(booking.id)).netPaidVnd, '1500000');
            await assert.rejects(
                payments.record(booking.id, input('600000', 2), 'COLLECTION', admin.id),
                { code: 'PAYMENT_EXCEEDS_BALANCE' },
            );
            assert.equal((await payments.read(booking.id)).bookingVersion, 2);
            await assert.rejects(
                payments.record(booking.id, input('500000', 1), 'COLLECTION', admin.id),
                { code: 'BOOKING_CHANGED' },
            );
        },
    );
    await context.test(
        'only active admins record bounded refunds; cancellation does not refund automatically',
        async () => {
            const { booking } = await fixture();
            await payments.record(booking.id, input('2000000'), 'COLLECTION', reception.id);
            await assert.rejects(
                payments.record(booking.id, input('100000', 2), 'REFUND', reception.id),
                { status: 403 },
            );
            await assert.rejects(
                payments.record(booking.id, input('2000001', 2), 'REFUND', admin.id),
                { code: 'REFUND_EXCEEDS_PAID' },
            );
            await db.booking.update({
                where: { id: booking.id },
                data: { status: 'CANCELLED', cancelledAt: new Date() },
            });
            assert.equal((await payments.read(booking.id)).netPaidVnd, '2000000');
            await payments.record(booking.id, input('2000000', 2), 'REFUND', admin.id);
            assert.equal((await payments.read(booking.id)).netPaidVnd, '0');
            await assert.rejects(
                payments.record(booking.id, input('1', 3), 'COLLECTION', admin.id),
                { code: 'PAYMENT_STATE_INVALID' },
            );
            await db.staffUser.update({ where: { id: reception.id }, data: { isActive: false } });
            await assert.rejects(
                payments.record(booking.id, input('1', 3), 'COLLECTION', reception.id),
                { status: 401 },
            );
            await db.staffUser.update({ where: { id: reception.id }, data: { isActive: true } });
        },
    );
    await context.test(
        'HTTP boundaries reject missing auth, wrong origin, fractions, forged totals and unverified transfer records',
        async () => {
            const { booking } = await fixture();
            assert.equal(
                (await fetch(`${baseUrl}/api/v1/staff/bookings/${booking.id}/payments`)).status,
                401,
            );
            assert.equal(
                (await post(booking.id, input(), token, 'payments', 'https://untrusted.example'))
                    .status,
                403,
            );
            for (const body of [
                { ...input(), amountVnd: '1.5' },
                { ...input(), amountVnd: 100 },
                { ...input(), amountVnd: '0' },
                { ...input(), acknowledged: false },
                { ...input(), method: 'BANK_TRANSFER' },
                { ...input(), totalVnd: '1' },
            ])
                assert.equal((await post(booking.id, body)).status, 422);
            assert.equal((await post(booking.id, input(), token, 'refunds')).status, 403);
            assert.equal(
                (
                    await post(booking.id, {
                        ...input(),
                        method: 'BANK_TRANSFER',
                        externalReference: 'Fictional-ref-1',
                    })
                ).status,
                200,
            );
            const response = await fetch(
                `${baseUrl}/api/v1/staff/bookings/${booking.id}/payments`,
                { headers: { Authorization: `Bearer ${adminToken}` } },
            );
            assert.equal(response.headers.get('cache-control'), 'no-store');
            assert.equal(response.status, 200);
        },
    );
    await context.test(
        'sandbox URL uses exact multiplied amount, GMT+7 time, HMAC and private booking authorization',
        async () => {
            const { booking, management } = await fixture();
            await assert.rejects(
                online.create(
                    booking.id,
                    { operationId: randomUUID(), expectedVersion: 1, acknowledged: true },
                    { kind: 'GUEST', token: 'invalid' },
                    '127.0.0.1',
                ),
                { status: 401 },
            );
            const foreign = await fixture();
            await assert.rejects(online.guestSummary(booking.id, foreign.management), {
                status: 401,
            });
            const request = {
                operationId: randomUUID(),
                expectedVersion: 1,
                acknowledged: true as const,
            };
            const attempt = await online.create(
                booking.id,
                request,
                { kind: 'GUEST', token: management },
                '127.0.0.1',
            );
            assert.deepEqual(
                await online.create(
                    booking.id,
                    request,
                    { kind: 'GUEST', token: management },
                    '127.0.0.1',
                ),
                attempt,
            );
            const url = new URL(attempt.paymentUrl);
            assert.equal(url.origin, 'https://sandbox.vnpayment.vn');
            assert.equal(url.searchParams.get('vnp_Amount'), '200000000');
            const values = Object.fromEntries(url.searchParams);
            assert.equal(values.vnp_SecureHash, vnpaySignature(values, config.secret));
            const timestampUrl = new URL(
                vnpayPaymentUrl(
                    config,
                    {
                        id: randomUUID(),
                        amountVnd: 1000000n,
                        createdAt: new Date('2026-12-11T17:00:00Z'),
                        expiresAt: new Date('2026-12-11T17:15:00Z'),
                    },
                    '127.0.0.1',
                ),
            );
            assert.equal(timestampUrl.searchParams.get('vnp_CreateDate'), '20261212000000');
            assert.equal(url.searchParams.get('vnp_TxnRef'), attempt.attemptId.replaceAll('-', ''));
            await assert.rejects(
                online.create(
                    booking.id,
                    { ...request, operationId: randomUUID() },
                    { kind: 'GUEST', token: management },
                    '127.0.0.1',
                ),
                { code: 'PAYMENT_PENDING' },
            );
        },
    );
    await context.test(
        'IPN validates merchant, signature, amount and transaction identity; duplicate callbacks never collect real funds',
        async () => {
            const { booking, management } = await fixture();
            const attempt = await online.create(
                booking.id,
                { operationId: randomUUID(), expectedVersion: 1, acknowledged: true },
                { kind: 'GUEST', token: management },
                '127.0.0.1',
            );
            const signed = callback(attempt.attemptId);
            assert.equal(
                verifyVnpayQuery(
                    { ...signed, vnp_TxnRef: [attempt.attemptId, attempt.attemptId] },
                    config,
                ),
                null,
            );
            assert.equal((await online.ipn({ ...signed, vnp_Amount: '1' })).RspCode, '97');
            assert.equal((await online.ipn(callback(attempt.attemptId, '1'))).RspCode, '04');
            assert.equal((await online.ipn({ ...signed, vnp_TmnCode: 'OTHER' })).RspCode, '97');
            const results = await Promise.all([online.ipn(signed), online.ipn(signed)]);
            assert.deepEqual(results.map((row) => row.RspCode).sort(), ['00', '02']);
            const summary = await online.guestSummary(booking.id, management);
            assert.equal(summary.sandboxPaidVnd, '2000000');
            assert.equal(summary.netPaidVnd, '0');
            assert.equal(summary.canStart, false);
            assert.equal(await db.bookingPayment.count({ where: { bookingId: booking.id } }), 0);
            assert.equal(
                (await db.booking.findUniqueOrThrow({ where: { id: booking.id } })).version,
                1,
            );
            const conflicting = callback(attempt.attemptId, '2000000', '123456788');
            assert.equal((await online.ipn(conflicting)).RspCode, '99');
            assert.equal(
                (await db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.attemptId } }))
                    .requiresReview,
                true,
            );
        },
    );
    await context.test(
        'sandbox rejects amounts beyond the provider limit without leaving a pending attempt',
        async () => {
            const { booking, management } = await fixture();
            await db.booking.update({
                where: { id: booking.id },
                data: { totalVnd: 10000000000n, roomSubtotalVnd: 10000000000n },
            });
            await assert.rejects(
                online.create(
                    booking.id,
                    { operationId: randomUUID(), expectedVersion: 1, acknowledged: true },
                    { kind: 'GUEST', token: management },
                    '127.0.0.1',
                ),
                { code: 'PAYMENT_AMOUNT_LIMIT' },
            );
            assert.equal(await db.paymentAttempt.count({ where: { bookingId: booking.id } }), 0);
        },
    );
    await context.test(
        'expiry permits a new attempt; late signed success is retained for review and return never settles',
        async () => {
            const { booking, management } = await fixture();
            const attempt = await online.create(
                booking.id,
                { operationId: randomUUID(), expectedVersion: 1, acknowledged: true },
                { kind: 'GUEST', token: management },
                '127.0.0.1',
            );
            await db.paymentAttempt.update({
                where: { id: attempt.attemptId },
                data: {
                    createdAt: new Date(Date.now() - 1200000),
                    expiresAt: new Date(Date.now() - 60000),
                },
            });
            const next = await online.create(
                booking.id,
                { operationId: randomUUID(), expectedVersion: 1, acknowledged: true },
                { kind: 'GUEST', token: management },
                '127.0.0.1',
            );
            assert.notEqual(next.attemptId, attempt.attemptId);
            await db.booking.update({
                where: { id: booking.id },
                data: { status: 'CANCELLED', cancelledAt: new Date() },
            });
            assert.equal(
                (await online.ipn(callback(attempt.attemptId, '2000000', '123456780'))).RspCode,
                '00',
            );
            assert.equal(
                (await db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.attemptId } }))
                    .requiresReview,
                true,
            );
            const app = express();
            app.use('/payments', createPaymentsRouter(db, config, 'http://127.0.0.1:5173'));
            app.use(errorHandler);
            const server = createServer(app);
            await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
            const address = server.address();
            assert.ok(address && typeof address !== 'string');
            try {
                const response = await fetch(
                    `http://127.0.0.1:${address.port}/payments/vnpay/return?${new URLSearchParams(callback(next.attemptId, '2000000', '123456781'))}`,
                    { redirect: 'manual' },
                );
                assert.equal(response.status, 303);
                assert.equal(
                    response.headers.get('location'),
                    `http://127.0.0.1:5173/payment-result#attempt=${next.attemptId}`,
                );
                const invalidReturn = await fetch(
                    `http://127.0.0.1:${address.port}/payments/vnpay/return?vnp_TxnRef=${next.attemptId}`,
                    { redirect: 'manual' },
                );
                assert.equal(
                    invalidReturn.headers.get('location'),
                    'http://127.0.0.1:5173/payment-result',
                );
                assert.equal(
                    (await db.paymentAttempt.findUniqueOrThrow({ where: { id: next.attemptId } }))
                        .status,
                    'PENDING',
                );
                const ipn = await fetch(
                    `http://127.0.0.1:${address.port}/payments/vnpay/ipn?${new URLSearchParams(callback(next.attemptId, '2000000', '123456781'))}`,
                );
                assert.equal(ipn.headers.get('cache-control'), 'no-store');
                assert.equal((await ipn.json()).RspCode, '00');
            } finally {
                await new Promise<void>((resolve, reject) =>
                    server.close((error) => (error ? reject(error) : resolve())),
                );
            }
        },
    );
}
