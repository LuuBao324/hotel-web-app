import { createStaffCancellationService } from '../../src/modules/bookings/staff-cancellation.service.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { hash } from 'argon2';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import {
    addCalendarDays,
    getPropertyDate,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

export async function runStaffBookingsChecks(
    context: TestContext,
    database: PrismaClient,
    baseUrl: string,
) {
    const password = 'Fictional-booking-reader-2027';
    const passwordHash = await hash(password);
    const admin = await database.staffUser.create({
        data: { normalizedEmail: 'booking-admin@example.test', passwordHash, role: 'ADMIN' },
    });
    const receptionist = await database.staffUser.create({
        data: {
            normalizedEmail: 'booking-reader@example.test',
            passwordHash,
            role: 'RECEPTIONIST',
        },
    });
    const identity = createIdentityService(database, process.env.STAFF_JWT_SECRET!);
    const adminToken = (
        await identity.login({ email: admin.normalizedEmail, password }, 'booking-reader-tests')
    ).accessToken;
    const readerToken = (
        await identity.login(
            { email: receptionist.normalizedEmail, password },
            'booking-reader-tests',
        )
    ).accessToken;
    const room = await database.roomType.create({
        data: {
            slug: `read-bookings-${randomUUID()}`,
            name: 'Accepted Garden Room',
            description: 'Fictional booking reader fixture.',
            maxGuests: 2,
            pricePerNight: 500000,
            isPublished: true,
        },
    });
    const start = addCalendarDays(getPropertyDate(), 1300);
    for (let index = 0; index < 5; index++) {
        const key = {
            roomTypeId: room.id,
            stayDate: toCalendarDate(addCalendarDays(start, index)),
        };
        await database.roomInventoryDay.create({ data: { ...key, allotment: 10 } });
        await database.roomDailyRate.create({ data: { ...key, pricePerNight: 500000 } });
    }
    const ids: string[] = [];
    const bookingService = createBookingService(database, bookingPolicy);
    for (const [index, offset] of [0, 0, 1, 2, 3].entries()) {
        const checkIn = addCalendarDays(start, offset);
        const booking = await bookingService.createBooking(
            {
                roomTypeId: room.id,
                checkIn,
                checkOut: addCalendarDays(checkIn, 2),
                guests: 2,
                guest: {
                    name: `Fictional Guest ${index}`,
                    email: `guest-${index}@example.test`,
                    phone: '+84000000000',
                },
                reviewedTotalVnd: '1000000',
                reviewedPolicyVersion: bookingPolicy.version,
            },
            randomUUID(),
        );
        ids.push(booking.bookingId);
    }
    await createStaffCancellationService(database).cancel(
        ids[1],
        'Fictional cancelled fixture',
        admin.id,
    );
    const range = `arrivalFrom=${start}&arrivalTo=${addCalendarDays(start, 3)}`;
    function request(path: string, token: string | null = readerToken, method = 'GET') {
        return fetch(`${baseUrl}/api/v1/staff/bookings${path}`, {
            method,
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
    }
    await context.test(
        'booking list and details reject unauthenticated access without returning guest data',
        async () => {
            for (const path of [`?${range}`, `/${ids[0]}`]) {
                for (const token of [null, 'invalid.token.signature']) {
                    const response = await request(path, token);
                    assert.equal(response.status, 401);
                    assert.equal(response.headers.get('cache-control'), 'no-store');
                    const body = await response.json();
                    assert.equal('data' in body, false);
                    assert.ok(body.requestId);
                    assert.ok(!JSON.stringify(body).includes('guest-0@example.test'));
                }
                const cookieOnly = await fetch(`${baseUrl}/api/v1/staff/bookings${path}`, {
                    headers: { Cookie: 'staff_refresh=fictional' },
                });
                assert.equal(cookieOnly.status, 401);
            }
        },
    );
    await context.test(
        'both staff roles can list bounded arrival summaries without contact data or session fields',
        async () => {
            for (const token of [adminToken, readerToken]) {
                const response = await request(`?${range}`, token);
                assert.equal(response.status, 200);
                assert.equal(response.headers.get('cache-control'), 'no-store');
                const body = await response.json();
                assert.equal(body.data.length, 4);
                assert.equal(body.pagination.nextCursor, null);
                assert.deepEqual(
                    new Set(body.data.map((row: { id: string }) => row.id)),
                    new Set(ids.slice(0, 4)),
                );
                for (const row of body.data) {
                    assert.deepEqual(
                        Object.keys(row).sort(),
                        [
                            'id',
                            'reference',
                            'status',
                            'checkIn',
                            'checkOut',
                            'guests',
                            'guestName',
                            'roomNameSnapshot',
                            'totalVnd',
                            'currency',
                        ].sort(),
                    );
                    assert.equal(row.totalVnd, '1000000');
                    assert.equal(row.checkOut.length, 10);
                }
            }
        },
    );
    await context.test(
        'keyset pagination handles tied arrival dates without duplicates or skipped rows',
        async () => {
            const seen: string[] = [];
            let cursor: string | null = null;
            for (let page = 0; page < 5; page++) {
                const response = await request(
                    `?${range}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
                );
                assert.equal(response.status, 200);
                const body = await response.json();
                assert.equal(body.data.length, 1);
                seen.push(body.data[0].id);
                cursor = body.pagination.nextCursor;
                if (!cursor) break;
            }
            assert.equal(new Set(seen).size, 4);
            assert.deepEqual(new Set(seen), new Set(ids.slice(0, 4)));
            assert.deepEqual(seen.slice(0, 2), ids.slice(0, 2).sort());
        },
    );
    await context.test(
        'status and exact reference filters intersect the exclusive arrival range',
        async () => {
            const cancelled = await (await request(`?${range}&status=CANCELLED`)).json();
            assert.deepEqual(
                cancelled.data.map((row: { id: string }) => row.id),
                [ids[1]],
            );
            const confirmed = await (await request(`?${range}&status=CONFIRMED`)).json();
            assert.equal(confirmed.data.length, 3);
            const booking = await database.booking.findUniqueOrThrow({ where: { id: ids[1] } });
            const exact = await (
                await request(`?${range}&reference=${booking.reference.toLowerCase()}`)
            ).json();
            assert.equal(exact.data[0].id, ids[1]);
            assert.equal(
                (
                    await (
                        await request(`?${range}&reference=${booking.reference}&status=CONFIRMED`)
                    ).json()
                ).data.length,
                0,
            );
            const excluded = await database.booking.findUniqueOrThrow({ where: { id: ids[4] } });
            assert.equal(
                (await (await request(`?${range}&reference=${excluded.reference}`)).json()).data
                    .length,
                0,
            );
        },
    );
    await context.test(
        'detail shows immutable accepted prices, policy, ordered nights and history rather than current rates',
        async () => {
            await database.roomType.update({
                where: { id: room.id },
                data: { name: 'Changed Catalogue Name' },
            });
            await database.roomDailyRate.updateMany({
                where: { roomTypeId: room.id },
                data: { pricePerNight: 999999 },
            });
            for (const token of [adminToken, readerToken]) {
                const response = await request(`/${ids[0]}`, token);
                assert.equal(response.status, 200);
                const detail = (await response.json()).data;
                assert.equal(detail.guestEmail, 'guest-0@example.test');
                assert.equal(detail.guestPhone, '+84000000000');
                assert.equal(detail.roomNameSnapshot, 'Accepted Garden Room');
                assert.equal(detail.roomSubtotalVnd, '1000000');
                assert.equal(detail.totalVnd, '1000000');
                assert.equal(detail.policySnapshot.version, bookingPolicy.version);
                assert.deepEqual(
                    detail.nights.map((night: { date: string; priceVnd: number }) => [
                        night.date,
                        night.priceVnd,
                    ]),
                    [
                        [start, 500000],
                        [addCalendarDays(start, 1), 500000],
                    ],
                );
                assert.equal(detail.events[0].eventType, 'CREATED');
                assert.equal('staffUserId' in detail.events[0], false);
                assert.equal(detail.hasMoreEvents, false);
                assert.equal('idempotencyRequest' in detail, false);
            }
            const cancelled = (await (await request(`/${ids[1]}`)).json()).data;
            assert.equal(cancelled.status, 'CANCELLED');
            assert.ok(cancelled.cancelledAt);
            assert.ok(
                cancelled.nights.every((night: { releasedAt: string | null }) => night.releasedAt),
            );
            assert.equal(cancelled.events[0].eventType, 'CANCELLED');
            assert.equal((await request(`/${randomUUID()}`)).status, 404);
        },
    );
    await context.test(
        'staff can create one audited multi-room desk booking and safely retry it',
        async () => {
            const key = randomUUID();
            const booking = {
                checkIn: addCalendarDays(start, 4),
                checkOut: addCalendarDays(start, 5),
                guests: 3,
                rooms: [
                    { roomTypeId: room.id, quantity: 1, guests: 2 },
                    { roomTypeId: room.id, quantity: 1, guests: 1 },
                ],
                guest: {
                    name: 'Fictional Desk Guest',
                    email: 'desk-guest@example.test',
                    phone: '+84000000000',
                },
                reviewedTotalVnd: '1999998',
                reviewedPolicyVersion: bookingPolicy.version,
                paymentChoice: 'HOTEL',
            };
            function post(token: string | null, source = 'PHONE', input = booking) {
                return fetch(`${baseUrl}/api/v1/staff/bookings`, {
                    method: 'POST',
                    headers: {
                        ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        'Content-Type': 'application/json',
                        Origin: 'http://127.0.0.1:5173',
                        'Idempotency-Key': key,
                    },
                    body: JSON.stringify({ source, booking: input }),
                });
            }
            assert.equal((await post(null)).status, 401);
            assert.equal(
                (await post(readerToken, 'PHONE', { ...booking, paymentChoice: 'ONLINE_SANDBOX' }))
                    .status,
                422,
            );
            assert.equal(
                (await post(readerToken, 'PHONE', { ...booking, reviewedTotalVnd: '1' })).status,
                409,
            );
            const response = await post(readerToken);
            assert.equal(response.status, 201);
            const receipt = (await response.json()).data;
            assert.equal(receipt.status, 'CONFIRMED');
            assert.equal(receipt.totalVnd, booking.reviewedTotalVnd);
            assert.deepEqual((await (await post(readerToken)).json()).data, receipt);
            assert.equal((await post(readerToken, 'WALK_IN')).status, 409);
            assert.equal((await post(adminToken)).status, 409);
            const saved = await database.booking.findUniqueOrThrow({
                where: { id: receipt.bookingId },
                include: { events: true, rooms: true },
            });
            assert.equal(saved.rooms.length, 2);
            assert.equal(saved.events.length, 1);
            assert.equal(saved.events[0].staffUserId, receptionist.id);
            assert.equal(saved.events[0].reason, 'Phone reservation');
        },
    );
    await context.test('invalid filters and generic booking mutations are rejected', async () => {
        for (const query of [
            '',
            range + '&limit=51',
            range + '&limit=1&limit=2',
            range + '&status=UNRECOGNIZED',
            range + '&reference=H-123',
            range + '&cursor=invalid',
            range + '&include=guest',
            `arrivalFrom=${start}&arrivalTo=${start}`,
            `arrivalFrom=${start}&arrivalTo=${addCalendarDays(start, 94)}`,
            `arrivalFrom=2027-02-30&arrivalTo=2027-03-05`,
        ]) {
            assert.equal((await request(`?${query}`)).status, 422);
        }
        assert.equal((await request('/not-a-uuid')).status, 422);
        for (const method of ['POST', 'PATCH', 'PUT', 'DELETE'])
            assert.equal((await request(`/${ids[0]}`, readerToken, method)).status, 404);
        assert.equal((await fetch(`${baseUrl}/api/v1/bookings/${ids[0]}`)).status, 404);
        await database.staffUser.update({
            where: { id: receptionist.id },
            data: { isActive: false },
        });
        assert.equal((await request(`?${range}`)).status, 401);
        assert.equal((await request(`/${ids[0]}`)).status, 401);
    });
}
