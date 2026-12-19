import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import { hash } from 'argon2';
import type { TestContext } from 'node:test';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createBookingServicesService } from '../../src/modules/hotel-services/booking-services.service.js';
import { createPaymentsService } from '../../src/modules/payments/payments.service.js';
import { createOnlinePaymentsService } from '../../src/modules/payments/online-payments.service.js';
import { createPaymentsRouter } from '../../src/modules/payments/payments.routes.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import {
    addCalendarDays,
    getPropertyDate,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';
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
        'online checkout holds stock, confirms once by IPN and makes late success reviewable',
        async () => {
            await db.roomType.update({ where: { id: type.id }, data: { isPublished: true } });
            const service = createBookingService(db, bookingPolicy, 'LOCAL', secret, config);
            const checkIn = addCalendarDays(getPropertyDate(), 29);
            const checkOut = addCalendarDays(checkIn, 1);
            const stayDate = toCalendarDate(checkIn);
            await db.roomInventoryDay.create({
                data: { roomTypeId: type.id, stayDate, allotment: 1 },
            });
            await db.roomDailyRate.create({
                data: { roomTypeId: type.id, stayDate, pricePerNight: 1000000 },
            });
            const request = {
                roomTypeId: type.id,
                checkIn,
                checkOut,
                guests: 1,
                guest: {
                    name: 'Fictional Checkout Guest',
                    email: 'checkout@example.test',
                    phone: '+84000000000',
                },
                reviewedTotalVnd: '1000000',
                reviewedPolicyVersion: bookingPolicy.version,
                paymentChoice: 'ONLINE_SANDBOX',
            };
            const key = randomUUID();
            const held = await service.createBooking(request, key);
            assert.equal(held.status, 'PENDING_PAYMENT');
            if (held.status !== 'PENDING_PAYMENT') assert.fail('Expected checkout receipt');
            assert.deepEqual(await service.createBooking(request, key), held);
            assert.equal(await db.outboxEvent.count({ where: { bookingId: held.bookingId } }), 0);
            assert.equal(await db.bookingEvent.count({ where: { bookingId: held.bookingId } }), 0);
            assert.deepEqual(await online.checkoutStatus(held.attemptId), {
                status: 'PENDING',
                requiresReview: false,
            });
            await assert.rejects(
                service.createBooking({ ...request, paymentChoice: 'HOTEL' }, randomUUID()),
                { code: 'ROOM_UNAVAILABLE' },
            );
            const firstIPN = callback(held.attemptId, '1000000', '562199911');
            const onTime = await online.ipn(firstIPN);
            assert.equal(onTime.RspCode, '00');
            assert.deepEqual(await online.ipn(firstIPN), onTime);
            assert.equal(
                (await db.booking.findUniqueOrThrow({ where: { id: held.bookingId } })).status,
                'CONFIRMED',
            );
            assert.equal(
                await db.outboxEvent.count({
                    where: { bookingId: held.bookingId, eventType: 'BOOKING_CONFIRMED' },
                }),
                1,
            );
            assert.equal(
                await db.bookingPayment.count({ where: { bookingId: held.bookingId } }),
                0,
            );

            const secondDate = toCalendarDate(checkOut);
            await db.roomInventoryDay.create({
                data: { roomTypeId: type.id, stayDate: secondDate, allotment: 1 },
            });
            await db.roomDailyRate.create({
                data: { roomTypeId: type.id, stayDate: secondDate, pricePerNight: 1000000 },
            });
            const next = { ...request, checkIn: checkOut, checkOut: addCalendarDays(checkOut, 1) };
            const expired = await service.createBooking(next, randomUUID());
            if (expired.status !== 'PENDING_PAYMENT') assert.fail('Expected checkout receipt');
            await db.$executeRaw`UPDATE bookings SET hold_expires_at = created_at - interval '1 minute' WHERE id = ${expired.bookingId}::uuid`;
            await db.$executeRaw`UPDATE payment_attempts
                SET created_at = created_at - interval '16 minutes', expires_at = created_at - interval '1 minute'
                WHERE id = ${expired.attemptId}::uuid`;
            assert.deepEqual(await online.checkoutStatus(expired.attemptId), {
                status: 'EXPIRED',
                requiresReview: false,
            });
            const replacement = await service.createBooking(
                { ...next, paymentChoice: 'HOTEL' },
                randomUUID(),
            );
            assert.equal(replacement.status, 'CONFIRMED');
            const lateIPN = callback(expired.attemptId, '1000000', '562199912');
            const late = await online.ipn(lateIPN);
            assert.equal(late.RspCode, '00');
            assert.deepEqual(await online.ipn(lateIPN), late);
            assert.deepEqual(await online.checkoutStatus(expired.attemptId), {
                status: 'SUCCEEDED',
                requiresReview: true,
            });
            assert.equal(
                (await db.booking.findUniqueOrThrow({ where: { id: expired.bookingId } })).status,
                'PENDING_PAYMENT',
            );
            assert.equal(
                await db.outboxEvent.count({ where: { bookingId: expired.bookingId } }),
                0,
            );
        },
    );
    await context.test(
        'guest account resumes only its own active checkout and lists expired holds',
        async (test) => {
            const { createGuestAccountRouter } =
                await import('../../src/modules/guest-accounts/guest-account.routes.js');
            const app = express();
            app.use('/guest', createGuestAccountRouter(config));
            app.use(errorHandler);
            const server = createServer(app);
            await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
            test.after(
                () =>
                    new Promise<void>((resolve, reject) =>
                        server.close((error) => (error ? reject(error) : resolve())),
                    ),
            );
            const address = server.address();
            assert.ok(address && typeof address !== 'string');
            const url = `http://127.0.0.1:${address.port}/guest/reservations`;
            async function profile() {
                const token = randomBytes(32).toString('base64url');
                const guest = await db.guestAccount.create({
                    data: {
                        googleSubject: randomUUID(),
                        email: `checkout-${randomUUID()}@example.test`,
                        name: 'Fictional Guest',
                        sessions: {
                            create: {
                                tokenHash: createHash('sha256').update(token).digest('hex'),
                                expiresAt: new Date(Date.now() + 600000),
                            },
                        },
                    },
                });
                return { guest, token };
            }
            const owner = await profile();
            const other = await profile();
            const checkIn = addCalendarDays(getPropertyDate(), 31);
            const stayDate = toCalendarDate(checkIn);
            await db.roomInventoryDay.create({
                data: { roomTypeId: type.id, stayDate, allotment: 2 },
            });
            await db.roomDailyRate.create({
                data: { roomTypeId: type.id, stayDate, pricePerNight: 1000000 },
            });
            const held = await createBookingService(
                db,
                bookingPolicy,
                'LOCAL',
                secret,
                config,
            ).createBooking(
                {
                    rooms: [{ roomTypeId: type.id, quantity: 1, guests: 2, children: 1 }],
                    checkIn,
                    checkOut: addCalendarDays(checkIn, 1),
                    guests: 2,
                    children: 1,
                    guest: {
                        name: 'Fictional Guest',
                        email: owner.guest.email,
                        phone: '+84000000000',
                    },
                    reviewedTotalVnd: '1000000',
                    reviewedPolicyVersion: bookingPolicy.version,
                    paymentChoice: 'ONLINE_SANDBOX',
                },
                randomUUID(),
                owner.guest.id,
            );
            if (held.status !== 'PENDING_PAYMENT') assert.fail('Expected checkout receipt');
            const ownerCookie = { Cookie: 'serein_guest=' + owner.token };
            const list = () => fetch(url, { headers: ownerCookie });
            const resume = (token?: string, origin = 'http://127.0.0.1:5173') =>
                fetch(url + '/' + held.bookingId + '/checkout/resume', {
                    method: 'POST',
                    headers: {
                        Origin: origin,
                        'Content-Type': 'application/json',
                        ...(token ? { Cookie: 'serein_guest=' + token } : {}),
                    },
                    body: '{}',
                });
            assert.equal((await resume()).status, 401);
            assert.equal((await resume(other.token)).status, 404);
            assert.equal((await resume(owner.token, 'https://example.test')).status, 403);
            assert.deepEqual(
                await (
                    await fetch(url, { headers: { Cookie: 'serein_guest=' + other.token } })
                ).json(),
                { data: [] },
            );
            const active = await list();
            assert.equal(active.headers.get('cache-control'), 'no-store');
            const [row] = (await active.json()).data;
            assert.equal(row.id, held.bookingId);
            assert.equal(row.checkout.state, 'READY');
            assert.equal(row.children, 1);
            assert.equal(row.roomCount, 1);
            assert.equal('paymentUrl' in row.checkout, false);
            assert.deepEqual(await (await resume(owner.token)).json(), {
                data: { state: 'READY', paymentUrl: held.paymentUrl },
            });
            assert.equal(
                await db.paymentAttempt.count({ where: { bookingId: held.bookingId } }),
                1,
            );
            await db.booking.update({
                where: { id: held.bookingId },
                data: { holdExpiresAt: new Date(0) },
            });
            assert.deepEqual(await (await resume(owner.token)).json(), {
                data: { state: 'EXPIRED' },
            });
            assert.equal((await (await list()).json()).data[0].checkout.state, 'EXPIRED');
            await db.paymentAttempt.update({
                where: { id: held.attemptId },
                data: { requiresReview: true },
            });
            assert.deepEqual(await (await resume(owner.token)).json(), {
                data: { state: 'REVIEW' },
            });
        },
    );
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
        'verified guest and sandbox payment use the posted service balance',
        async () => {
            const { booking, management } = await fixture();
            const service = await db.hotelService.create({
                data: {
                    name: 'Fictional sandbox service',
                    description: 'Test only.',
                    unit: 'PER_STAY',
                    priceVnd: 150000,
                },
            });
            const staff = await db.staffUser.findUniqueOrThrow({ where: { id: admin.id } });
            const [clock] = await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
            const request = await db.bookingServiceRequest.create({
                data: {
                    id: randomUUID(),
                    bookingId: booking.id,
                    serviceId: service.id,
                    serviceName: service.name,
                    unit: 'PER_STAY',
                    unitPriceVnd: 150000,
                    quantity: 1,
                    serviceDate: booking.checkIn,
                    status: 'FULFILLED',
                    createdById: staff.id,
                    updatedById: staff.id,
                    chargedById: staff.id,
                    chargedAt: clock.now,
                },
            });
            const summary = await online.guestSummary(booking.id, management);
            assert.equal(summary.serviceChargesVnd, '150000');
            assert.equal(summary.totalVnd, '2150000');
            const attempt = await online.create(
                booking.id,
                { operationId: randomUUID(), expectedVersion: booking.version },
                { kind: 'GUEST', token: management },
                '127.0.0.1',
            );
            assert.equal(attempt.amountVnd, '2150000');
            await createBookingServicesService(db).action(
                booking.id,
                request.id,
                {
                    action: 'REVERSE_CHARGE',
                    reason: 'Correct the sandbox reservation balance.',
                },
                admin.id,
            );
            const corrected = await online.guestSummary(booking.id, management);
            assert.equal(corrected.serviceChargesVnd, '0');
            assert.equal(corrected.totalVnd, '2000000');
            const ipn = await online.ipn(callback(attempt.attemptId, '2150000', '123459991'));
            assert.equal(ipn.RspCode, '00');
            const result = await db.paymentAttempt.findUniqueOrThrow({
                where: { id: attempt.attemptId },
            });
            assert.equal(result.requiresReview, true);
            assert.equal(await db.bookingPayment.count({ where: { bookingId: booking.id } }), 0);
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
                const settledCheckout = await db.paymentAttempt.findFirstOrThrow({
                    where: { isCheckout: true, status: 'SUCCEEDED', requiresReview: false },
                });
                const status = await fetch(
                    `http://127.0.0.1:${address.port}/payments/vnpay/checkouts/${settledCheckout.id}`,
                );
                assert.equal(status.status, 200);
                assert.equal(status.headers.get('cache-control'), 'no-store');
                assert.deepEqual(await status.json(), {
                    data: { status: 'SUCCEEDED', requiresReview: false },
                });
            } finally {
                await new Promise<void>((resolve, reject) =>
                    server.close((error) => (error ? reject(error) : resolve())),
                );
            }
        },
    );
}
