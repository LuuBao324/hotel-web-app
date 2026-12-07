import { runStaffCalendarChecks } from './staff-calendar.checks.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { hash, argon2id } from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { createStaffRoomTypesService } from '../../src/modules/room-types/staff-room-types.service.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import {
    addCalendarDays,
    getPropertyDate,
    getStayDates,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

export async function runStaffRoomTypesChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    baseUrl: string,
) {
    const secret = process.env.STAFF_JWT_SECRET;
    assert.ok(secret);
    const password = 'Fictional-room-admin-2027';
    const passwordHash = await hash(password, { type: argon2id });
    const admin = await database.staffUser.create({
        data: { normalizedEmail: 'room-admin@example.test', passwordHash, role: 'ADMIN' },
    });
    const receptionist = await database.staffUser.create({
        data: {
            normalizedEmail: 'room-receptionist@example.test',
            passwordHash,
            role: 'RECEPTIONIST',
        },
    });
    const identity = createIdentityService(database, secret);
    await database.authRateLimit.deleteMany();
    const adminToken = (
        await identity.login({ email: admin.normalizedEmail, password }, 'room-admin-tests')
    ).accessToken;
    const receptionistToken = (
        await identity.login({ email: receptionist.normalizedEmail, password }, 'room-admin-tests')
    ).accessToken;
    const service = createStaffRoomTypesService(database);
    const otherDatabase = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url, max: 2 }),
    });
    const otherService = createStaffRoomTypesService(otherDatabase);
    const endpoint = `${baseUrl}/api/v1/staff/room-types`;
    const input = {
        slug: 'admin-test-garden-room',
        name: 'Garden Room',
        description: 'A fictional test room.',
        pricePerNight: 500000,
        maxGuests: 4,
    };
    let createdId = 0;

    function request(
        method: string,
        path = '',
        body?: unknown,
        token: string | null = adminToken,
        origin = 'http://127.0.0.1:5173',
    ) {
        return fetch(`${endpoint}${path}`, {
            method,
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...(body ? { 'Content-Type': 'application/json', Origin: origin } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
        });
    }
    async function detail(id = createdId) {
        const response = await request('GET', `/${id}`);
        assert.equal(response.status, 200);
        return (await response.json()).data;
    }
    function editable(room: typeof input) {
        return {
            slug: room.slug,
            name: room.name,
            description: room.description,
            pricePerNight: room.pricePerNight,
            maxGuests: room.maxGuests,
        };
    }
    async function bookableRoom() {
        const room = await database.roomType.create({
            data: { ...input, slug: `test-${randomUUID()}`, isPublished: true },
        });
        const checkIn = addCalendarDays(getPropertyDate(), 40);
        const checkOut = addCalendarDays(checkIn, 2);
        const dates = getStayDates(checkIn, checkOut);
        await database.roomInventoryDay.createMany({
            data: dates.map((day) => ({
                roomTypeId: room.id,
                stayDate: toCalendarDate(day),
                allotment: 1,
            })),
        });
        await database.roomDailyRate.createMany({
            data: dates.map((day) => ({
                roomTypeId: room.id,
                stayDate: toCalendarDate(day),
                pricePerNight: 500000,
            })),
        });
        return {
            room,
            bookingInput: {
                roomTypeId: room.id,
                checkIn,
                checkOut,
                guests: 3,
                guest: {
                    name: 'Fictional Catalogue Guest',
                    email: 'catalogue-guest@example.test',
                    phone: '+84000000000',
                },
                reviewedTotalVnd: '1000000',
                reviewedPolicyVersion: bookingPolicy.version,
            },
        };
    }
    async function waitForWriters(locker: pg.Client, count: number) {
        const deadline = Date.now() + 2000;
        let waiting = 0;
        while (waiting < count && Date.now() < deadline) {
            await locker.query('SELECT pg_stat_clear_snapshot()');
            const activity = await locker.query<{ count: string }>(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%SELECT id FROM room_types WHERE id%'",
            );
            waiting = Number(activity.rows[0].count);
            if (waiting < count) await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.equal(waiting, count, 'Writers must contend on the parent room-type lock.');
    }

    try {
        await context.test('only ADMIN can read and write the staff catalogue', async () => {
            for (const [method, path, body] of [
                ['GET', '', undefined],
                ['GET', '/1', undefined],
                ['POST', '', input],
                ['PUT', '/1', { ...input, expectedVersion: 1 }],
                ['PATCH', '/1/publication', { isPublished: true, expectedVersion: 1 }],
            ] as const) {
                assert.equal((await request(method, path, body, null)).status, 401);
                assert.equal((await request(method, path, body, receptionistToken)).status, 403);
            }
        });
        await context.test(
            'create defaults to a draft, normalizes text and enforces unique slugs',
            async () => {
                const response = await request('POST', '', { ...input, name: '  Garden Room  ' });
                assert.equal(response.status, 201);
                assert.equal(response.headers.get('cache-control'), 'no-store');
                const room = (await response.json()).data;
                createdId = room.id;
                assert.equal(room.name, 'Garden Room');
                assert.equal(room.isPublished, false);
                assert.equal(room.version, 1);
                assert.equal(
                    (await fetch(`${baseUrl}/api/v1/room-types/${createdId}`)).status,
                    404,
                );
                const duplicate = await request('POST', '', input);
                assert.equal(duplicate.status, 409);
                assert.equal((await duplicate.json()).code, 'SLUG_CONFLICT');
                assert.equal(await database.roomType.count({ where: { slug: input.slug } }), 1);
            },
        );
        await context.test(
            'publication and editing change public data without exposing internal version fields',
            async () => {
                const current = await detail();
                const published = await request('PATCH', `/${createdId}/publication`, {
                    isPublished: true,
                    expectedVersion: current.version,
                });
                assert.equal(published.status, 200);
                const room = (await published.json()).data;
                assert.equal(room.version, current.version + 1);
                const edited = await request('PUT', `/${createdId}`, {
                    ...input,
                    name: 'Updated Garden Room',
                    expectedVersion: room.version,
                });
                assert.equal(edited.status, 200);
                const publicResponse = await fetch(`${baseUrl}/api/v1/room-types/${createdId}`);
                assert.equal(publicResponse.status, 200);
                const publicRoom = (await publicResponse.json()).data;
                assert.equal(publicRoom.name, 'Updated Garden Room');
                assert.equal('version' in publicRoom, false);
                assert.equal('slug' in publicRoom, false);
                const latest = await detail();
                assert.equal(
                    (
                        await request('PATCH', `/${createdId}/publication`, {
                            isPublished: false,
                            expectedVersion: latest.version,
                        })
                    ).status,
                    200,
                );
                assert.equal(
                    (await fetch(`${baseUrl}/api/v1/room-types/${createdId}`)).status,
                    404,
                );
            },
        );
        await context.test(
            'invalid bodies, query strings and origins cannot change catalogue data',
            async () => {
                for (const changes of [
                    { maxGuests: 0 },
                    { maxGuests: 21 },
                    { pricePerNight: -1 },
                    { pricePerNight: 1.5 },
                    { pricePerNight: '500000' },
                    { name: '  ' },
                    { description: 'x'.repeat(2001) },
                    { slug: 'Bad Slug' },
                    { isPublished: true },
                    { role: 'ADMIN' },
                ]) {
                    assert.equal((await request('POST', '', { ...input, ...changes })).status, 422);
                }
                for (const query of ['?cursor=0', '?limit=51', '?limit=1&limit=2', '?sort=name'])
                    assert.equal((await request('GET', query)).status, 422);
                assert.equal((await request('PUT', `/${createdId}`, input)).status, 422);
                assert.equal((await request('GET', '/0')).status, 422);
                assert.equal((await request('GET', '/2147483647')).status, 404);
                assert.equal(
                    (await request('POST', '', input, adminToken, 'https://attacker.example'))
                        .status,
                    403,
                );
                assert.equal((await request('DELETE', `/${createdId}`)).status, 404);
            },
        );
        await context.test(
            'cursor pagination is bounded, newest first and does not repeat records',
            async () => {
                const first = await request('GET', '?limit=1');
                const page = await first.json();
                assert.equal(page.data.length, 1);
                assert.ok(page.pagination.nextCursor);
                const second = await request(
                    'GET',
                    `?limit=1&cursor=${page.pagination.nextCursor}`,
                );
                const next = await second.json();
                assert.equal(next.data.length, 1);
                assert.ok(next.data[0].id < page.data[0].id);
            },
        );
        await context.test(
            'stale versions are rejected and two database clients cannot overwrite each other',
            async () => {
                const current = await detail();
                const locker = new pg.Client({ connectionString: url });
                await locker.connect();
                try {
                    await locker.query('BEGIN');
                    await locker.query('SELECT id FROM room_types WHERE id = $1 FOR UPDATE', [
                        createdId,
                    ]);
                    const pending = Promise.allSettled([
                        service.update(
                            createdId,
                            {
                                ...editable(current),
                                name: 'First edit',
                                expectedVersion: current.version,
                            },
                            admin.id,
                        ),
                        otherService.update(
                            createdId,
                            {
                                ...editable(current),
                                name: 'Second edit',
                                expectedVersion: current.version,
                            },
                            admin.id,
                        ),
                    ]);
                    let results;
                    try {
                        await waitForWriters(locker, 2);
                    } finally {
                        await locker.query('COMMIT');
                        results = await pending;
                    }
                    assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
                    const rejected = results.find((row) => row.status === 'rejected');
                    assert.ok(rejected?.status === 'rejected');
                    assert.equal(rejected.reason.code, 'ROOM_TYPE_CHANGED');
                    assert.equal((await detail()).version, current.version + 1);
                    const stale = await request('PUT', `/${createdId}`, {
                        ...input,
                        expectedVersion: current.version,
                    });
                    assert.equal(stale.status, 409);
                    assert.equal((await stale.json()).code, 'ROOM_TYPE_CHANGED');
                } finally {
                    await locker.end();
                }
            },
        );
        await context.test(
            'capacity reductions protect upcoming guests and catalogue edits preserve accepted prices',
            async () => {
                const { room, bookingInput } = await bookableRoom();
                const booking = await createBookingService(database, bookingPolicy).createBooking(
                    bookingInput,
                    randomUUID(),
                );
                const lower = await request('PUT', `/${room.id}`, {
                    ...editable(room),
                    maxGuests: 2,
                    expectedVersion: room.version,
                });
                assert.equal(lower.status, 409);
                assert.equal((await lower.json()).code, 'CAPACITY_IN_USE');
                const edited = await request('PUT', `/${room.id}`, {
                    ...editable(room),
                    name: 'Renamed room',
                    pricePerNight: 999999,
                    expectedVersion: room.version,
                });
                assert.equal(edited.status, 200);
                const agreement = await database.booking.findUniqueOrThrow({
                    where: { id: booking.bookingId },
                    include: { nights: true },
                });
                assert.equal(agreement.roomNameSnapshot, room.name);
                assert.equal(agreement.totalVnd, 1000000n);
                assert.ok(
                    agreement.nights.every(
                        (night) => night.priceVnd === 500000 && night.releasedAt === null,
                    ),
                );
                assert.ok(
                    (
                        await database.roomDailyRate.findMany({ where: { roomTypeId: room.id } })
                    ).every((rate) => rate.pricePerNight === 500000),
                );
                const latest = await detail(room.id);
                assert.equal(
                    (
                        await request('PATCH', `/${room.id}/publication`, {
                            isPublished: false,
                            expectedVersion: latest.version,
                        })
                    ).status,
                    200,
                );
                assert.equal(
                    (await database.booking.findUniqueOrThrow({ where: { id: booking.bookingId } }))
                        .status,
                    'CONFIRMED',
                );
            },
        );
        await context.test(
            'unpublishing and booking creation share the parent lock and cannot cross incorrectly',
            async () => {
                const { room, bookingInput } = await bookableRoom();
                const locker = new pg.Client({ connectionString: url });
                await locker.connect();
                try {
                    await locker.query('BEGIN');
                    await locker.query('SELECT id FROM room_types WHERE id = $1 FOR UPDATE', [
                        room.id,
                    ]);
                    const edit = service.update(
                        room.id,
                        { isPublished: false, expectedVersion: room.version },
                        admin.id,
                    );
                    const editResult = Promise.allSettled([edit]);
                    await waitForWriters(locker, 1);
                    const creation = createBookingService(
                        otherDatabase,
                        bookingPolicy,
                    ).createBooking(bookingInput, randomUUID());
                    const pending = Promise.allSettled([creation]);
                    let bookingResults;
                    try {
                        await waitForWriters(locker, 2);
                    } finally {
                        await locker.query('COMMIT');
                        bookingResults = await pending;
                    }
                    assert.equal((await editResult)[0].status, 'fulfilled');
                    const result = bookingResults[0];
                    assert.equal(result.status, 'rejected');
                    if (result.status === 'rejected')
                        assert.equal(result.reason.code, 'ROOM_UNAVAILABLE');
                    assert.equal(
                        await database.booking.count({ where: { roomTypeId: room.id } }),
                        0,
                    );
                    assert.equal(
                        await database.bookingNight.count({ where: { roomTypeId: room.id } }),
                        0,
                    );
                } finally {
                    await locker.query('ROLLBACK').catch(() => undefined);
                    await locker.end();
                }
            },
        );
        await runStaffCalendarChecks(context, database, url, request, admin.id, receptionistToken);
        await context.test(
            'role/status changes are enforced by middleware and again inside writes',
            async () => {
                const current = await detail();
                await database.staffUser.update({
                    where: { id: admin.id },
                    data: { role: 'RECEPTIONIST' },
                });
                assert.equal((await request('GET')).status, 403);
                await assert.rejects(
                    service.update(
                        createdId,
                        { ...editable(current), expectedVersion: current.version },
                        admin.id,
                    ),
                    { status: 403 },
                );
                await database.staffUser.update({
                    where: { id: admin.id },
                    data: { role: 'ADMIN', isActive: false },
                });
                assert.equal((await request('GET')).status, 401);
                await assert.rejects(
                    service.create({ ...input, slug: 'disabled-staff-room' }, admin.id),
                    { status: 401 },
                );
            },
        );
    } finally {
        await otherDatabase.$disconnect();
    }
}
