import { readFile, unlink } from 'node:fs/promises';
import { linkGuestBookings } from '../../src/modules/guest-accounts/link-guest-bookings.js';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import pg from 'pg';
import { z } from 'zod';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import {
    createBookingService,
    type BookingPolicy,
} from '../../src/modules/bookings/bookings.service.js';
import type { BookingInput } from '../../src/modules/bookings/bookings.schemas.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import { HttpError } from '../../src/shared/errors/http-error.js';
import {
    addCalendarDays,
    getPropertyDate,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

const testPolicy: BookingPolicy = {
    version: 'transaction-test-v1',
    terms: 'Fictional test policy; not a production default.',
    getCancellationDeadline: (arrival) =>
        new Date(`${addCalendarDays(arrival, -1)}T18:00:00+07:00`),
};

export async function runBookingTransactionChecks(
    context: TestContext,
    database: PrismaClient,
    connectionString: string,
    baseUrl: string,
): Promise<void> {
    const label = `booking-race-${randomUUID().slice(0, 8)}`;
    const left = new PrismaClient({
        adapter: new PrismaPg({ connectionString, max: 2, application_name: `${label}-left` }),
    });
    const right = new PrismaClient({
        adapter: new PrismaPg({ connectionString, max: 2, application_name: `${label}-right` }),
    });
    const monitor = new pg.Pool({ connectionString, max: 2 });
    const first = createBookingService(left, testPolicy);
    const second = createBookingService(right, testPolicy);

    async function fixture() {
        const room = await database.roomType.create({
            data: {
                slug: `transaction-room-${randomUUID()}`,
                name: 'Fictional Race Room',
                description: 'Owned by the transaction integration suite.',
                pricePerNight: 1500000,
                maxGuests: 3,
                isPublished: true,
            },
        });
        const checkIn = addCalendarDays(getPropertyDate(), 30);
        const checkOut = addCalendarDays(checkIn, 2);
        const dates: [string, string] = [checkIn, addCalendarDays(checkIn, 1)];
        await database.roomInventoryDay.createMany({
            data: dates.map((date) => ({
                roomTypeId: room.id,
                stayDate: toCalendarDate(date),
                allotment: 1,
            })),
        });
        await database.roomDailyRate.createMany({
            data: dates.map((date, index) => ({
                roomTypeId: room.id,
                stayDate: toCalendarDate(date),
                pricePerNight: index === 0 ? 1500000 : 1700000,
            })),
        });
        const input: BookingInput = {
            roomTypeId: room.id,
            checkIn,
            checkOut,
            guests: 2,
            guest: { name: 'Test Guest', email: 'guest@example.test', phone: '+84000000000' },
            reviewedTotalVnd: '3200000',
            reviewedPolicyVersion: testPolicy.version,
        };
        return { room, input, dates };
    }

    type Fixture = Awaited<ReturnType<typeof fixture>>;
    async function withFixture(name: string, action: (f: Fixture) => Promise<void>) {
        await context.test(name, async () => {
            const f = await fixture();
            try {
                await action(f);
            } finally {
                await database.$transaction(async (tx) => {
                    await tx.idempotencyRequest.deleteMany({
                        where: { booking: { roomTypeId: f.room.id } },
                    });
                    await tx.outboxEvent.deleteMany({
                        where: { booking: { roomTypeId: f.room.id } },
                    });
                    await tx.bookingEvent.deleteMany({
                        where: { booking: { roomTypeId: f.room.id } },
                    });
                    await tx.bookingNight.deleteMany({
                        where: { booking: { roomTypeId: f.room.id } },
                    });
                    await tx.bookingAgreement.deleteMany({
                        where: { booking: { roomTypeId: f.room.id } },
                    });
                    await tx.bookingAccessGrant.deleteMany({
                        where: { booking: { roomTypeId: f.room.id } },
                    });
                    await tx.booking.deleteMany({ where: { roomTypeId: f.room.id } });
                    await tx.roomDailyRate.deleteMany({ where: { roomTypeId: f.room.id } });
                    await tx.roomInventoryDay.deleteMany({ where: { roomTypeId: f.room.id } });
                    await tx.roomType.delete({ where: { id: f.room.id } });
                });
            }
        });
    }

    async function assertCounts(f: Fixture, bookings: number) {
        assert.equal(await database.booking.count({ where: { roomTypeId: f.room.id } }), bookings);
        assert.equal(
            await database.bookingRoom.count({ where: { roomTypeId: f.room.id, position: 1 } }),
            bookings,
        );
        assert.equal(
            await database.bookingNight.count({ where: { roomTypeId: f.room.id } }),
            bookings * 2,
        );
        assert.equal(
            await database.bookingEvent.count({ where: { booking: { roomTypeId: f.room.id } } }),
            bookings,
        );
        assert.equal(
            await database.idempotencyRequest.count({
                where: { booking: { roomTypeId: f.room.id } },
            }),
            bookings,
        );
    }

    function errorCode(code: string) {
        return (error: unknown) => error instanceof HttpError && error.code === code;
    }

    async function synchronizedRace(f: Fixture, keys: [string, string]) {
        const blocker = await monitor.connect();
        let pending:
            | Promise<PromiseSettledResult<Awaited<ReturnType<typeof first.createBooking>>>[]>
            | undefined;
        try {
            await blocker.query('BEGIN');
            await blocker.query(
                'SELECT room_type_id FROM room_inventory_days WHERE room_type_id = $1 ORDER BY stay_date FOR UPDATE',
                [f.room.id],
            );
            pending = Promise.allSettled([
                first.createBooking(f.input, keys[0]),
                second.createBooking(f.input, keys[1]),
            ]);
            const deadline = Date.now() + 2500;
            let waiting = 0;
            while (Date.now() < deadline) {
                const locks = await monitor.query<{ waiting: number }>(
                    `SELECT count(*)::integer AS waiting FROM pg_stat_activity
                     WHERE application_name IN ($1, $2) AND wait_event_type = 'Lock'`,
                    [`${label}-left`, `${label}-right`],
                );
                waiting = locks.rows[0]?.waiting ?? 0;
                if (waiting === 2) break;
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
            assert.equal(
                waiting,
                2,
                'Both independent clients must overlap before releasing inventory.',
            );
            await blocker.query('COMMIT');
            return await pending;
        } finally {
            await blocker.query('ROLLBACK');
            blocker.release();
            if (pending) await pending;
        }
    }

    try {
        await withFixture('two independent clients cannot both book the final room', async (f) => {
            const results = await synchronizedRace(f, [randomUUID(), randomUUID()]);
            assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
            const failure = results.find((result) => result.status === 'rejected');
            assert.ok(failure?.status === 'rejected');
            assert.ok(errorCode('ROOM_UNAVAILABLE')(failure.reason));
            await assertCounts(f, 1);
            const response = await fetch(
                `${baseUrl}/api/v1/availability?checkIn=${f.input.checkIn}&checkOut=${f.input.checkOut}&guests=2`,
            );
            assert.equal(response.status, 200);
            const body: unknown = await response.json();
            assert.ok(
                typeof body === 'object' &&
                    body !== null &&
                    'data' in body &&
                    Array.isArray(body.data),
            );
            assert.ok(
                !body.data.some(
                    (item: unknown) =>
                        typeof item === 'object' &&
                        item !== null &&
                        'roomType' in item &&
                        typeof item.roomType === 'object' &&
                        item.roomType !== null &&
                        'id' in item.roomType &&
                        item.roomType.id === f.room.id,
                ),
            );
        });

        await withFixture(
            'concurrent duplicate keys replay one minimal acknowledgement',
            async (f) => {
                const key = randomUUID();
                const results = await synchronizedRace(f, [key, key]);
                const [a, b] = results;
                assert.ok(a?.status === 'fulfilled');
                assert.ok(b?.status === 'fulfilled');
                assert.deepEqual(a.value, b.value);
                assert.deepEqual(Object.keys(a.value).sort(), [
                    'bookingId',
                    'currency',
                    'reference',
                    'status',
                    'totalVnd',
                ]);
                assert.deepEqual(await first.createBooking(f.input, key), a.value);
                await assert.rejects(
                    second.createBooking({ ...f.input, guests: 3 }, key),
                    errorCode('IDEMPOTENCY_CONFLICT'),
                );
                await assertCounts(f, 1);
            },
        );

        await withFixture(
            'a multi-night failure rolls back its key and permits a corrected retry',
            async (f) => {
                const key = randomUUID();
                const day = {
                    roomTypeId_stayDate: {
                        roomTypeId: f.room.id,
                        stayDate: toCalendarDate(f.dates[1]),
                    },
                };
                await database.roomInventoryDay.update({ where: day, data: { allotment: 0 } });
                await assert.rejects(
                    first.createBooking(f.input, key),
                    errorCode('ROOM_UNAVAILABLE'),
                );
                await assertCounts(f, 0);
                assert.equal(
                    await database.idempotencyRequest.count({ where: { idempotencyKey: key } }),
                    0,
                );
                await database.roomInventoryDay.update({ where: day, data: { allotment: 1 } });
                await first.createBooking(f.input, key);
                await assertCounts(f, 1);
            },
        );

        await withFixture('rejects a stay containing a stop-sell day', async (f) => {
            await database.roomInventoryDay.update({
                where: {
                    roomTypeId_stayDate: {
                        roomTypeId: f.room.id,
                        stayDate: toCalendarDate(f.dates[1]),
                    },
                },
                data: { stopSell: true },
            });
            await assert.rejects(
                first.createBooking(f.input, randomUUID()),
                errorCode('ROOM_UNAVAILABLE'),
            );
            await assertCounts(f, 0);
        });

        await withFixture(
            'missing nightly prices cannot fall back to the catalogue price',
            async (f) => {
                await database.roomDailyRate.deleteMany({ where: { roomTypeId: f.room.id } });
                await assert.rejects(
                    first.createBooking(f.input, randomUUID()),
                    errorCode('ROOM_UNAVAILABLE'),
                );
                await assertCounts(f, 0);
            },
        );

        await withFixture(
            'rejects changed prices and policies without saving allocations',
            async (f) => {
                const key = randomUUID();
                await assert.rejects(
                    first.createBooking({ ...f.input, reviewedTotalVnd: '1' }, key),
                    errorCode('PRICE_CHANGED'),
                );
                await assert.rejects(
                    first.createBooking({ ...f.input, reviewedPolicyVersion: 'old-version' }, key),
                    errorCode('POLICY_CHANGED'),
                );
                await assertCounts(f, 0);
                await first.createBooking(f.input, key);
                const newerPolicyService = createBookingService(right, {
                    ...testPolicy,
                    version: 'test-v2',
                });
                const replay = await newerPolicyService.createBooking(f.input, key);
                assert.equal(replay.totalVnd, '3200000');
            },
        );

        await withFixture(
            'rejects invalid input, past dates, unpublished rooms and excess occupancy',
            async (f) => {
                await assert.rejects(
                    first.createBooking({ ...f.input, status: 'CONFIRMED' }, randomUUID()),
                    errorCode('VALIDATION_ERROR'),
                );
                await assert.rejects(
                    first.createBooking(f.input, 'not-a-uuid'),
                    errorCode('VALIDATION_ERROR'),
                );
                await assert.rejects(
                    first.createBooking(
                        {
                            ...f.input,
                            checkIn: addCalendarDays(getPropertyDate(), -2),
                            checkOut: addCalendarDays(getPropertyDate(), -1),
                        },
                        randomUUID(),
                    ),
                    errorCode('STAY_EXPIRED'),
                );
                await assert.rejects(
                    first.createBooking({ ...f.input, guests: 4 }, randomUUID()),
                    errorCode('ROOM_UNAVAILABLE'),
                );
                await database.roomType.update({
                    where: { id: f.room.id },
                    data: { isPublished: false },
                });
                await assert.rejects(
                    first.createBooking(f.input, randomUUID()),
                    errorCode('ROOM_UNAVAILABLE'),
                );
                await assertCounts(f, 0);
            },
        );

        await withFixture(
            'an event write failure rolls back booking, nights and idempotency',
            async (f) => {
                const fault = await monitor.connect();
                const trigger = `reject_created_${randomUUID().replaceAll('-', '')}`;
                const key = randomUUID();
                try {
                    await fault.query(`CREATE FUNCTION pg_temp.reject_booking_event() RETURNS trigger
                    LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Injected test event failure'; END $$`);
                    await fault.query(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON booking_events
                    FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_booking_event()`);
                    await assert.rejects(
                        first.createBooking(f.input, key),
                        (error: unknown) =>
                            error instanceof Error &&
                            error.message.includes('Injected test event failure'),
                    );
                    await assertCounts(f, 0);
                    assert.equal(
                        await database.idempotencyRequest.count({ where: { idempotencyKey: key } }),
                        0,
                    );
                } finally {
                    await fault.query(`DROP TRIGGER IF EXISTS "${trigger}" ON booking_events`);
                    await fault.query('DROP FUNCTION IF EXISTS pg_temp.reject_booking_event()');
                    fault.release();
                }
                await first.createBooking(f.input, key);
                await assertCounts(f, 1);
            },
        );
        const acknowledgementSchema = z
            .object({
                data: z
                    .object({
                        bookingId: z.uuid(),
                        reference: z.string().min(1),
                        status: z.literal('CONFIRMED'),
                        totalVnd: z.literal('3200000'),
                        currency: z.literal('VND'),
                    })
                    .strict(),
            })
            .strict();

        const sessionToken = randomBytes(32).toString('base64url');
        const owner = await database.guestAccount.create({
            data: {
                googleSubject: randomUUID(),
                name: 'Test Guest',
                email: 'guest@example.test',
                sessions: {
                    create: {
                        tokenHash: createHash('sha256').update(sessionToken).digest('hex'),
                        expiresAt: new Date(Date.now() + 600000),
                    },
                },
            },
        });
        const accountHeaders = {
            Cookie: 'serein_guest=' + sessionToken,
            Origin: 'http://127.0.0.1:5173',
        };
        async function postBooking(input: unknown, key?: string) {
            const headers: Record<string, string> = {
                'Content-Type': 'application/json',
                ...accountHeaders,
            };
            if (key !== undefined) headers['Idempotency-Key'] = key;
            return fetch(`${baseUrl}/api/v1/bookings`, {
                method: 'POST',
                headers,
                body: JSON.stringify(input),
            });
        }

        async function assertHttpError(response: Response, status: number, code: string) {
            assert.equal(response.status, status);
            assert.match(response.headers.get('content-type') ?? '', /application\/json/);
            const body: unknown = await response.json();
            const parsed = z
                .object({ code: z.string(), message: z.string(), requestId: z.uuid() })
                .parse(body);
            assert.equal(parsed.code, code);
            assert.equal(parsed.requestId, response.headers.get('X-Request-Id'));
            assert.ok(!JSON.stringify(body).includes('redacted-sentinel'));
        }

        await withFixture(
            'HTTP creation returns server data and retries do not allocate twice',
            async (f) => {
                const input = { ...f.input, reviewedPolicyVersion: bookingPolicy.version };
                const key = randomUUID();
                const response = await postBooking(input, key);
                assert.equal(response.status, 201);
                assert.equal(response.headers.get('Cache-Control'), 'no-store');
                const result = acknowledgementSchema.parse(await response.json());
                const repeat = await postBooking(input, key);
                assert.equal(repeat.status, 201);
                assert.deepEqual(await repeat.json(), result);
                const saved = await database.booking.findUniqueOrThrow({
                    where: { id: result.data.bookingId },
                });
                assert.equal(saved.reference, result.data.reference);
                assert.equal(saved.guestEmail, input.guest.email);
                assert.equal(saved.ownerId, owner.id);
                const list = await fetch(baseUrl + '/api/v1/guest/reservations', {
                    headers: accountHeaders,
                });
                assert.equal(list.status, 200);
                assert.ok(
                    (await list.json()).data.some((row: { id: string }) => row.id === saved.id),
                );
                const editProfile = (body: unknown, headers: Record<string, string>) =>
                    fetch(baseUrl + '/api/v1/guest/profile', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json', ...headers },
                        body: JSON.stringify(body),
                    });
                const edits = { name: ' Updated Guest ', phone: ' +84 912 345 678 ' };
                assert.equal(
                    (await editProfile(edits, { Origin: accountHeaders.Origin })).status,
                    401,
                );
                assert.equal(
                    (
                        await editProfile(edits, {
                            ...accountHeaders,
                            Origin: 'https://example.test',
                        })
                    ).status,
                    403,
                );
                assert.equal(
                    (await editProfile({ ...edits, email: 'other@example.test' }, accountHeaders))
                        .status,
                    422,
                );
                assert.equal(
                    (await editProfile({ ...edits, phone: '123' }, accountHeaders)).status,
                    422,
                );
                const responseProfile = await editProfile(edits, accountHeaders);
                assert.equal(responseProfile.status, 200);
                assert.equal(responseProfile.headers.get('Cache-Control'), 'no-store');
                const session = await fetch(baseUrl + '/api/v1/guest/session', {
                    headers: accountHeaders,
                });
                assert.deepEqual((await session.json()).data.guest, {
                    id: owner.id,
                    email: owner.email,
                    name: 'Updated Guest',
                    phone: '+84 912 345 678',
                });
                const unchanged = await database.booking.findUniqueOrThrow({
                    where: { id: saved.id },
                });
                assert.equal(unchanged.guestName, saved.guestName);
                assert.equal(unchanged.guestPhone, saved.guestPhone);
                assert.equal(
                    (await editProfile({ name: 'Updated Guest', phone: ' ' }, accountHeaders))
                        .status,
                    200,
                );
                const other = await database.guestAccount.create({
                    data: { googleSubject: randomUUID(), name: 'Other guest', email: owner.email },
                });
                const otherToken = randomBytes(32).toString('base64url');
                await database.guestSession.create({
                    data: {
                        guestId: other.id,
                        tokenHash: createHash('sha256').update(otherToken).digest('hex'),
                        expiresAt: new Date(Date.now() + 600000),
                    },
                });
                const accessUrl = baseUrl + '/api/v1/guest/reservations/' + saved.id + '/access';
                const open = (token: string) =>
                    fetch(accessUrl, {
                        method: 'POST',
                        headers: {
                            ...accountHeaders,
                            Cookie: 'serein_guest=' + token,
                            'Content-Type': 'application/json',
                        },
                        body: '{}',
                    });
                assert.equal((await open(otherToken)).status, 404);
                assert.equal((await open(sessionToken)).status, 200);
                assert.equal(
                    (
                        await fetch(baseUrl + '/api/v1/bookings', {
                            method: 'POST',
                            headers: {
                                Origin: accountHeaders.Origin,
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify(input),
                        })
                    ).status,
                    422,
                );
                assert.equal(saved.totalVnd, 3200000n);
                assert.equal(
                    saved.cancellationDeadlineAt.toISOString(),
                    bookingPolicy.getCancellationDeadline(input.checkIn).toISOString(),
                );
                assert.deepEqual(saved.policySnapshot, {
                    version: bookingPolicy.version,
                    terms: bookingPolicy.terms,
                });
                await assertHttpError(
                    await postBooking({ ...input, guests: 3 }, key),
                    409,
                    'IDEMPOTENCY_CONFLICT',
                );
                await assertCounts(f, 1);
                await assertHttpError(
                    await fetch(`${baseUrl}/api/v1/bookings/${saved.reference}`),
                    404,
                    'NOT_FOUND',
                );
            },
        );

        await withFixture(
            'anonymous checkout, scoped email recovery and verified Google ownership',
            async (f) => {
                const input = {
                    ...f.input,
                    guest: {
                        ...f.input.guest,
                        name: 'Guest <Example>',
                        email: randomUUID() + '@example.test',
                    },
                    reviewedPolicyVersion: bookingPolicy.version,
                };
                const post = (path: string, body: object, key?: string) =>
                    fetch(baseUrl + '/api/v1/' + path, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Origin: accountHeaders.Origin,
                            ...(key ? { 'Idempotency-Key': key } : {}),
                        },
                        body: JSON.stringify(body),
                    });
                const key = randomUUID();
                const response = await post('bookings', input, key);
                assert.equal(response.status, 201);
                const receipt = acknowledgementSchema.parse(await response.json());
                const bookingId = receipt.data.bookingId;
                assert.deepEqual(await (await post('bookings', input, key)).json(), receipt);
                const { loadNotificationMessage } =
                    await import('../../src/modules/notifications/notification-message.js');
                const event = await database.outboxEvent.findFirstOrThrow({
                    where: { bookingId, eventType: 'BOOKING_CONFIRMED' },
                });
                const message = await loadNotificationMessage(database, event);
                const link = /#view=([A-Za-z0-9_-]{43})/.exec(message.text);
                assert.ok(link);
                assert.ok(message.html?.includes('Guest &lt;Example&gt;'));
                assert.ok(message.html.includes(`#view=${link[1]}`));
                for (let index = 0; index < 2; index++) {
                    const view = await post('booking-email/view', { token: link[1] });
                    assert.equal(view.status, 200);
                    assert.ok(!JSON.stringify(await view.json()).includes(input.guest.email));
                }
                assert.equal(
                    (
                        await post('booking-email/reservations/access', {
                            accessToken: link[1],
                            bookingId,
                        })
                    ).status,
                    401,
                );
                const issued = await post('booking-email/codes', {
                    email: input.guest.email.toUpperCase(),
                });
                assert.equal(issued.status, 202);
                const {
                    data: { challengeId },
                } = await issued.json();
                const mailbox = '.local/booking-codes/' + challengeId + '.json';
                try {
                    const local = JSON.parse(await readFile(mailbox, 'utf8'));
                    const code = /\b[0-9]{6}\b/.exec(local.text)?.[0];
                    assert.ok(code);
                    assert.ok(local.html.includes('BOOKING ACCESS CODE'));
                    assert.ok(local.html.includes(`>${code}</p>`));
                    await database.bookingEmailChallenge.update({
                        where: { id: challengeId },
                        data: { expiresAt: new Date(0) },
                    });
                    assert.equal(
                        (await post('booking-email/codes/exchange', { challengeId, code })).status,
                        401,
                    );
                    await database.bookingEmailChallenge.update({
                        where: { id: challengeId },
                        data: { expiresAt: new Date(Date.now() + 60000) },
                    });
                    const exchanged = await post('booking-email/codes/exchange', {
                        challengeId,
                        code,
                    });
                    assert.equal(exchanged.status, 200);
                    const cookie = exchanged.headers.get('Set-Cookie')?.split(';')[0];
                    assert.ok(cookie);
                    const reopenedLink = await fetch(baseUrl + '/api/v1/booking-email/view', {
                        method: 'POST',
                        headers: {
                            Cookie: cookie,
                            Origin: accountHeaders.Origin,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({ token: link[1] }),
                    });
                    assert.equal(reopenedLink.status, 200);
                    assert.equal((await reopenedLink.json()).data.verified, true);
                    const {
                        data: { accessToken },
                    } = await exchanged.json();
                    assert.equal(
                        (await post('booking-email/codes/exchange', { challengeId, code })).status,
                        401,
                    );
                    const listed = await post('booking-email/reservations', { accessToken });
                    assert.equal(listed.status, 200);
                    assert.equal((await listed.json()).data[0].id, bookingId);
                    assert.equal(
                        (
                            await post('booking-email/reservations/access', {
                                accessToken,
                                bookingId: randomUUID(),
                            })
                        ).status,
                        401,
                    );
                    assert.equal(
                        (
                            await post('booking-email/reservations/access', {
                                accessToken,
                                bookingId,
                            })
                        ).status,
                        200,
                    );
                    const { id: otherOwner } = await database.guestAccount.create({
                        data: {
                            name: 'Verified owner',
                            googleSubject: randomUUID(),
                            email: input.guest.email,
                        },
                    });
                    await database.$transaction((tx) =>
                        linkGuestBookings(tx, otherOwner, input.guest.email.toUpperCase()),
                    );
                    await database.$transaction((tx) =>
                        linkGuestBookings(tx, owner.id, input.guest.email),
                    );
                    assert.equal(
                        (await database.booking.findUniqueOrThrow({ where: { id: bookingId } }))
                            .ownerId,
                        otherOwner,
                    );
                    assert.equal(
                        await database.bookingEvent.count({
                            where: { bookingId, eventType: 'OWNER_LINKED' },
                        }),
                        1,
                    );
                    const opened = await post('booking-email/reservations/access', {
                        accessToken,
                        bookingId,
                    });
                    const managementToken = (await opened.json()).data.accessToken;
                    const cancellation = await fetch(
                        baseUrl + '/api/v1/bookings/' + bookingId + '/cancellation',
                        {
                            method: 'POST',
                            headers: {
                                Authorization: 'Bearer ' + managementToken,
                                Origin: accountHeaders.Origin,
                                'Content-Type': 'application/json',
                            },
                            body: '{}',
                        },
                    );
                    assert.equal(cancellation.status, 200);
                    const unit = await database.bookingRoom.findUniqueOrThrow({
                        where: { bookingId_position: { bookingId, position: 1 } },
                    });
                    assert.equal(unit.status, 'CANCELLED');
                    assert.equal(unit.roomNameSnapshot, f.room.name);
                    assert.equal(
                        await database.bookingNight.count({
                            where: { bookingId, releasedAt: null },
                        }),
                        0,
                    );
                } finally {
                    await unlink(mailbox).catch(() => undefined);
                }
            },
        );

        await withFixture(
            'a mixed order keeps prices and capacity atomic across room types',
            async (f) => {
                const other = await fixture();
                const { roomTypeId: _legacyRoom, ...original } = f.input;
                const rooms = [
                    { roomTypeId: f.room.id, quantity: 1 },
                    { roomTypeId: other.room.id, quantity: 1 },
                ];
                const input = { ...original, rooms, guests: 5, reviewedTotalVnd: '6400000' };
                await assert.rejects(
                    first.createBooking(
                        { ...input, rooms: [{ roomTypeId: f.room.id, quantity: 2 }] },
                        randomUUID(),
                    ),
                    errorCode('ROOM_UNAVAILABLE'),
                );
                await assertCounts(f, 0);

                const key = randomUUID();
                const result = await first.createBooking(input, key);
                assert.equal(result.totalVnd, '6400000');
                assert.deepEqual(
                    await second.createBooking({ ...input, rooms: [...rooms].reverse() }, key),
                    result,
                );
                assert.equal(
                    await database.bookingRoom.count({ where: { bookingId: result.bookingId } }),
                    2,
                );
                assert.equal(
                    await database.bookingNight.count({
                        where: { bookingId: result.bookingId, releasedAt: null },
                    }),
                    4,
                );
                assert.equal(
                    await database.outboxEvent.count({ where: { bookingId: result.bookingId } }),
                    1,
                );

                const { createBookingAccessService } =
                    await import('../../src/modules/bookings/booking-access.service.js');
                const { createGuestBookingsService } =
                    await import('../../src/modules/bookings/guest-bookings.service.js');
                const access = createBookingAccessService(database);
                const proof = await access.issueVerification(result.bookingId);
                const session = await access.exchangeVerification(proof.token);
                const guest = createGuestBookingsService(database);
                assert.equal(
                    (await guest.cancellationPreview(result.bookingId, session.token))
                        .nightsToRelease,
                    4,
                );
                assert.equal(
                    (await guest.cancel(result.bookingId, session.token)).status,
                    'CANCELLED',
                );
                assert.equal(
                    (await guest.cancel(result.bookingId, session.token)).status,
                    'CANCELLED',
                );
                assert.equal(
                    await database.bookingNight.count({
                        where: { bookingId: result.bookingId, releasedAt: null },
                    }),
                    0,
                );
                assert.equal(
                    await database.bookingRoom.count({
                        where: { bookingId: result.bookingId, status: 'CANCELLED' },
                    }),
                    2,
                );
                await database.bookingAccessGrant.deleteMany({
                    where: { bookingId: result.bookingId },
                });
                await assert.rejects(
                    first.createBooking(
                        {
                            ...input,
                            rooms: [
                                { ...rooms[1], guests: 4 },
                                { ...rooms[0], guests: 1 },
                            ],
                        },
                        randomUUID(),
                    ),
                    errorCode('ROOM_UNAVAILABLE'),
                );
                const family = {
                    ...input,
                    children: 2,
                    rooms: [
                        { ...rooms[0], guests: 2, children: 1 },
                        { ...rooms[1], guests: 3, children: 1 },
                    ],
                };
                await assert.rejects(
                    first.createBooking(
                        {
                            ...family,
                            rooms: [
                                { ...family.rooms[0], children: 2 },
                                { ...family.rooms[1], children: 0 },
                            ],
                        },
                        randomUUID(),
                    ),
                    errorCode('VALIDATION_ERROR'),
                );
                const familyKey = randomUUID();
                const reviewed = await first.createBooking(family, familyKey);
                assert.deepEqual(await second.createBooking(family, familyKey), reviewed);
                await assert.rejects(
                    second.createBooking(
                        {
                            ...family,
                            rooms: [
                                { ...family.rooms[0], children: 0 },
                                { ...family.rooms[1], children: 2 },
                            ],
                        },
                        familyKey,
                    ),
                    errorCode('IDEMPOTENCY_CONFLICT'),
                );
                const savedUnits = await database.bookingRoom.findMany({
                    where: { bookingId: reviewed.bookingId },
                    orderBy: { position: 'asc' },
                    select: { roomTypeId: true, guestCount: true, childCount: true },
                });
                assert.deepEqual(savedUnits, [
                    { roomTypeId: f.room.id, guestCount: 2, childCount: 1 },
                    { roomTypeId: other.room.id, guestCount: 3, childCount: 1 },
                ]);
            },
        );

        await withFixture('HTTP final-room requests confirm at most one booking', async (f) => {
            const input = { ...f.input, reviewedPolicyVersion: bookingPolicy.version };
            const responses = await Promise.all([
                postBooking(input, randomUUID()),
                postBooking(input, randomUUID()),
            ]);
            assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
            for (const response of responses) {
                if (response.status === 201) acknowledgementSchema.parse(await response.json());
                else await assertHttpError(response, 409, 'ROOM_UNAVAILABLE');
            }
            await assertCounts(f, 1);
        });

        await withFixture(
            'HTTP rejects invalid bodies, missing keys and stale reviewed terms',
            async (f) => {
                const input = { ...f.input, reviewedPolicyVersion: bookingPolicy.version };
                await assertHttpError(await postBooking(input), 422, 'VALIDATION_ERROR');
                await assertHttpError(await postBooking(input, 'bad-key'), 422, 'VALIDATION_ERROR');
                await assertHttpError(
                    await postBooking({ ...input, status: 'CONFIRMED' }, randomUUID()),
                    422,
                    'VALIDATION_ERROR',
                );
                await assertHttpError(
                    await postBooking({ ...input, reviewedTotalVnd: '1' }, randomUUID()),
                    409,
                    'PRICE_CHANGED',
                );
                await assertHttpError(
                    await postBooking({ ...input, reviewedPolicyVersion: 'old' }, randomUUID()),
                    409,
                    'POLICY_CHANGED',
                );
                await assertCounts(f, 0);
            },
        );

        await withFixture(
            'HTTP parser errors are bounded, structured and do not expose request data',
            async (f) => {
                const request = (body: string, extraHeaders: Record<string, string> = {}) =>
                    fetch(`${baseUrl}/api/v1/bookings`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', ...extraHeaders },
                        body,
                    });
                await assertHttpError(
                    await request('{"private":"redacted-sentinel"'),
                    400,
                    'INVALID_JSON',
                );
                await assertHttpError(
                    await request(
                        JSON.stringify({
                            private: 'redacted-sentinel',
                            oversized: 'x'.repeat(9000),
                        }),
                    ),
                    413,
                    'PAYLOAD_TOO_LARGE',
                );
                await assertHttpError(
                    await request('{}', { 'Content-Encoding': 'unsupported-demo-encoding' }),
                    415,
                    'UNSUPPORTED_ENCODING',
                );
                await assertCounts(f, 0);
            },
        );
    } finally {
        await Promise.all([left.$disconnect(), right.$disconnect(), monitor.end()]);
    }
}
