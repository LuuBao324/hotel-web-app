import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import express from 'express';
import { hash } from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createGuestBookingsRouter } from '../../src/modules/bookings/guest-bookings.routes.js';
import { createBookingAccessService } from '../../src/modules/bookings/booking-access.service.js';
import { createStaffCancellationService } from '../../src/modules/bookings/staff-cancellation.service.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { errorHandler } from '../../src/middleware/error-handler.js';

export async function runGuestBookingsChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    bookingId: string,
    otherBookingId: string,
    rootUrl: string,
) {
    const other = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 2 }) });
    const secret = randomBytes(48).toString('hex');
    const access = createBookingAccessService(database);
    const app = express();
    app.set('trust proxy', 1);
    app.use('/bookings', createGuestBookingsRouter(database, secret));
    app.use('/replica', createGuestBookingsRouter(other, secret));
    app.use(errorHandler);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    const before = await database.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { nights: true },
    });
    async function signIn() {
        const issued = await access.issueVerification(bookingId);
        return access.exchangeVerification(issued.token);
    }
    function get(
        id: string,
        token?: string,
        suffix = '',
        extra: Record<string, string> = {},
        route = 'bookings',
    ) {
        return fetch(`${base}/${route}/${id}${suffix}`, {
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                'X-Forwarded-For': '198.51.100.210',
                ...extra,
            },
        });
    }
    try {
        await context.test(
            'verified reads return accepted prices and policy with a minimal private contract',
            async () => {
                const session = await signIn();
                const room = await database.roomType.findUniqueOrThrow({
                    where: { id: before.roomTypeId },
                });
                const rate = await database.roomDailyRate.findUniqueOrThrow({
                    where: {
                        roomTypeId_stayDate: {
                            roomTypeId: before.roomTypeId,
                            stayDate: before.checkIn,
                        },
                    },
                });
                try {
                    await database.roomType.update({
                        where: { id: room.id },
                        data: { name: 'Later catalogue name', pricePerNight: 900000 },
                    });
                    await database.roomDailyRate.update({
                        where: {
                            roomTypeId_stayDate: { roomTypeId: room.id, stayDate: before.checkIn },
                        },
                        data: { pricePerNight: 900000 },
                    });
                    const response = await get(bookingId, session.token);
                    assert.equal(response.status, 200);
                    assert.equal(response.headers.get('cache-control'), 'no-store');
                    assert.match(response.headers.get('vary') ?? '', /Authorization/);
                    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
                    const { data } = await response.json();
                    assert.deepEqual(
                        Object.keys(data).sort(),
                        [
                            'id',
                            'reference',
                            'status',
                            'checkIn',
                            'checkOut',
                            'guests',
                            'guest',
                            'room',
                            'nightlyRates',
                            'services',
                            'roomSubtotalVnd',
                            'totalVnd',
                            'currency',
                            'policy',
                            'cancellationDeadlineAt',
                            'createdAt',
                            'cancelledAt',
                        ].sort(),
                    );
                    assert.deepEqual(data.services, []);
                    assert.equal(data.id, bookingId);
                    assert.equal(data.reference, before.reference);
                    assert.deepEqual(data.guest, {
                        name: before.guestName,
                        email: before.guestEmail,
                        phone: before.guestPhone,
                    });
                    assert.equal(data.room.name, before.roomNameSnapshot);
                    assert.equal(data.totalVnd, before.totalVnd.toString());
                    assert.equal(data.roomSubtotalVnd, before.roomSubtotalVnd.toString());
                    assert.equal(data.currency, 'VND');
                    assert.deepEqual(data.policy, before.policySnapshot);
                    assert.equal(
                        data.cancellationDeadlineAt,
                        before.cancellationDeadlineAt.toISOString(),
                    );
                    assert.equal(data.checkIn, before.checkIn.toISOString().slice(0, 10));
                    assert.equal(data.checkOut, before.checkOut.toISOString().slice(0, 10));
                    assert.deepEqual(
                        data.nightlyRates,
                        before.nights
                            .sort((a, b) => a.stayDate.getTime() - b.stayDate.getTime())
                            .map((night) => ({
                                date: night.stayDate.toISOString().slice(0, 10),
                                priceVnd: night.priceVnd.toString(),
                            })),
                    );
                    assert.ok(!JSON.stringify(data).includes(session.token));
                    const after = await database.booking.findUniqueOrThrow({
                        where: { id: bookingId },
                        include: { nights: true },
                    });
                    assert.deepEqual(after, before);
                } finally {
                    await database.roomType.update({
                        where: { id: room.id },
                        data: { name: room.name, pricePerNight: room.pricePerNight },
                    });
                    await database.roomDailyRate.update({
                        where: {
                            roomTypeId_stayDate: { roomTypeId: room.id, stayDate: before.checkIn },
                        },
                        data: { pricePerNight: rate.pricePerNight },
                    });
                }
            },
        );
        await context.test('verified guests see service snapshots and charge status', async () => {
            const staff = await database.staffUser.create({
                data: {
                    normalizedEmail: 'guest-services-fixture@example.test',
                    passwordHash: await hash('Fictional-service-fixture-2027'),
                    role: 'ADMIN',
                },
            });
            const catalogue = await database.hotelService.create({
                data: {
                    name: 'Current catalogue name',
                    description: 'Fictional fixture.',
                    unit: 'PER_GUEST',
                    priceVnd: 250000,
                },
            });
            const [requested, posted, reversed, unrelated] = Array.from({ length: 4 }, () =>
                randomUUID(),
            ).sort();
            const data = {
                bookingId,
                serviceId: catalogue.id,
                serviceName: 'Accepted breakfast',
                serviceDate: before.checkIn,
                unit: 'PER_GUEST' as const,
                unitPriceVnd: 80000,
                quantity: 2,
                createdById: staff.id,
                updatedById: staff.id,
            };
            const charge = {
                status: 'FULFILLED' as const,
                chargedAt: before.createdAt,
                chargedById: staff.id,
            };
            try {
                await database.bookingServiceRequest.createMany({
                    data: [
                        { ...data, id: requested, status: 'SCHEDULED' },
                        { ...data, id: posted, ...charge },
                        {
                            ...data,
                            id: reversed,
                            ...charge,
                            reversedAt: before.createdAt,
                            reversedById: staff.id,
                            reversalReason: 'Internal note.',
                        },
                        { ...data, id: unrelated, bookingId: otherBookingId },
                    ],
                });
                const session = await signIn();
                const response = await get(bookingId, session.token);
                assert.equal(response.status, 200);
                const { data: stay } = await response.json();
                assert.deepEqual(
                    stay.services,
                    [
                        { id: requested, status: 'SCHEDULED', chargeStatus: 'NOT_POSTED' },
                        { id: posted, status: 'FULFILLED', chargeStatus: 'POSTED' },
                        { id: reversed, status: 'FULFILLED', chargeStatus: 'REVERSED' },
                    ].map((row) => ({
                        ...row,
                        name: 'Accepted breakfast',
                        date: before.checkIn.toISOString().slice(0, 10),
                        quantity: 2,
                        amountVnd: '160000',
                    })),
                );
                assert.equal(stay.totalVnd, before.totalVnd.toString());
                const forbidden = await get(otherBookingId, session.token);
                assert.equal(forbidden.status, 401);
                assert.equal('data' in (await forbidden.json()), false);
            } finally {
                await database.bookingServiceRequest.deleteMany({
                    where: { serviceId: catalogue.id },
                });
            }
        });
        await context.test(
            'unknown and cross-booking IDs share a denial and expose no guest information',
            async () => {
                const session = await signIn();
                const replies = [];
                for (const id of [otherBookingId, randomUUID()]) {
                    const response = await get(id, session.token);
                    assert.equal(response.status, 401);
                    const error = await response.json();
                    assert.equal(error.code, 'BOOKING_ACCESS_DENIED');
                    assert.ok(error.requestId);
                    assert.equal('data' in error, false);
                    assert.ok(!JSON.stringify(error).includes(before.guestEmail));
                    replies.push({ code: error.code, message: error.message });
                }
                assert.deepEqual(replies[0], replies[1]);
                assert.equal((await get(bookingId, session.token)).status, 200);
            },
        );
        await context.test(
            'references, cookies, query tokens, verification tokens and staff JWTs cannot authorize guest reads',
            async () => {
                const issued = await access.issueVerification(bookingId);
                const session = await access.exchangeVerification(issued.token);
                for (const token of [
                    undefined,
                    before.reference,
                    issued.token,
                    'bm1_' + 'a'.repeat(43),
                ])
                    assert.equal((await get(bookingId, token)).status, 401);
                assert.equal(
                    (
                        await get(bookingId, undefined, '', {
                            Cookie: `booking_access=${session.token}`,
                        })
                    ).status,
                    401,
                );
                assert.equal((await get(bookingId, undefined, '?token=fictional')).status, 401);
                assert.equal((await get('not-a-uuid', session.token)).status, 422);
                assert.equal((await get(bookingId, session.token, '?include=events')).status, 422);
                const staff = await database.staffUser.create({
                    data: {
                        normalizedEmail: `guest-read-${randomUUID()}@example.test`,
                        passwordHash: await hash('Fictional-read-password-2027'),
                        role: 'ADMIN',
                    },
                });
                const staffSecret = process.env.STAFF_JWT_SECRET;
                assert.ok(staffSecret);
                const staffSession = await createIdentityService(database, staffSecret).login(
                    { email: staff.normalizedEmail, password: 'Fictional-read-password-2027' },
                    'guest-read-staff',
                );
                assert.equal((await get(bookingId, staffSession.accessToken)).status, 401);
                assert.equal(
                    (
                        await fetch(`${rootUrl}/api/v1/staff/bookings/${bookingId}`, {
                            headers: { Authorization: `Bearer ${session.token}` },
                        })
                    ).status,
                    401,
                );
                assert.equal(
                    (
                        await fetch(`${rootUrl}/api/v1/bookings/${bookingId}`, {
                            headers: { Authorization: `Bearer ${session.token}` },
                        })
                    ).status,
                    404,
                );
            },
        );
        await context.test(
            'revocation, session replacement and expiry apply to subsequent read requests',
            async () => {
                const revoked = await signIn();
                await access.revokeManagement(revoked.token);
                assert.equal((await get(bookingId, revoked.token)).status, 401);
                const replaced = await signIn();
                const current = await signIn();
                assert.equal((await get(bookingId, replaced.token)).status, 401);
                assert.equal((await get(bookingId, current.token)).status, 200);
                const tokenHash = createHash('sha256').update(current.token).digest('hex');
                await database.$executeRaw`UPDATE booking_access_grants SET created_at = clock_timestamp() - INTERVAL '20 minutes', expires_at = clock_timestamp() - INTERVAL '5 minutes' WHERE token_hash = ${tokenHash}`;
                assert.equal((await get(bookingId, current.token)).status, 401);
            },
        );
        await context.test(
            'shared read throttling is independent from verification and works across clients',
            async () => {
                const session = await signIn();
                for (let index = 0; index < 60; index++)
                    assert.equal(
                        (
                            await get(
                                bookingId,
                                session.token,
                                '',
                                { 'X-Forwarded-For': '203.0.113.210' },
                                index % 2 ? 'replica' : 'bookings',
                            )
                        ).status,
                        200,
                    );
                const blocked = await get(bookingId, session.token, '', {
                    'X-Forwarded-For': '203.0.113.210',
                });
                assert.equal(blocked.status, 429);
                assert.equal(blocked.headers.get('retry-after'), '900');
                assert.equal(blocked.headers.get('cache-control'), 'no-store');
                assert.equal(
                    (
                        await get(bookingId, session.token, '', {
                            'X-Forwarded-For': '203.0.113.211',
                        })
                    ).status,
                    200,
                );
            },
        );
        await context.test(
            'verified guests can view cancelled history without staff actor IDs or reasons',
            async () => {
                const session = await signIn();
                const staff = await database.staffUser.create({
                    data: {
                        normalizedEmail: `cancel-read-${randomUUID()}@example.test`,
                        passwordHash: await hash('Fictional-cancel-read-2027'),
                        role: 'ADMIN',
                    },
                });
                await createStaffCancellationService(database).cancel(
                    bookingId,
                    'Private staff cancellation note',
                    staff.id,
                );
                const response = await get(bookingId, session.token);
                assert.equal(response.status, 200);
                const { data } = await response.json();
                assert.equal(data.status, 'CANCELLED');
                assert.ok(data.cancelledAt);
                assert.equal(data.totalVnd, before.totalVnd.toString());
                assert.equal('events' in data, false);
                assert.ok(!JSON.stringify(data).includes('Private staff cancellation note'));
                assert.ok(!JSON.stringify(data).includes(staff.id));
            },
        );
    } finally {
        await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
        );
        await other.$disconnect();
    }
}
