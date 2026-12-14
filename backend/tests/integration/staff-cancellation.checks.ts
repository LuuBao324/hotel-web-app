import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { hash } from 'argon2';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { createStaffCancellationService } from '../../src/modules/bookings/staff-cancellation.service.js';
import { createStaffCalendarService } from '../../src/modules/room-types/staff-calendar.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import { cancellationDecision } from '../../src/modules/bookings/booking-cancellation.js';
import {
    addCalendarDays,
    getPropertyDate,
    getStayDates,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

export async function runStaffCancellationChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    baseUrl: string,
) {
    const password = 'Fictional-cancellation-2027';
    const passwordHash = await hash(password);
    const admin = await database.staffUser.create({
        data: { normalizedEmail: 'cancel-admin@example.test', passwordHash, role: 'ADMIN' },
    });
    const reader = await database.staffUser.create({
        data: { normalizedEmail: 'cancel-reader@example.test', passwordHash, role: 'RECEPTIONIST' },
    });
    const identity = createIdentityService(database, process.env.STAFF_JWT_SECRET!);
    const adminToken = (
        await identity.login({ email: admin.normalizedEmail, password }, 'staff-cancel-tests')
    ).accessToken;
    const readerToken = (
        await identity.login({ email: reader.normalizedEmail, password }, 'staff-cancel-tests')
    ).accessToken;
    const other = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 3 }) });
    const service = createStaffCancellationService(database);
    const second = createStaffCancellationService(other);
    async function fixture() {
        const room = await database.roomType.create({
            data: {
                slug: `cancel-${randomUUID()}`,
                name: 'Accepted Cancellation Room',
                description: 'Fictional cancellation test room.',
                pricePerNight: 500000,
                maxGuests: 2,
                isPublished: true,
            },
        });
        const start = addCalendarDays(getPropertyDate(), 45);
        const end = addCalendarDays(start, 2);
        for (const date of getStayDates(start, end)) {
            const key = { roomTypeId: room.id, stayDate: toCalendarDate(date) };
            await database.roomInventoryDay.create({ data: { ...key, allotment: 1 } });
            await database.roomDailyRate.create({ data: { ...key, pricePerNight: 500000 } });
        }
        const input = {
            roomTypeId: room.id,
            checkIn: start,
            checkOut: end,
            guests: 2,
            guest: {
                name: 'Fictional Cancellation Guest',
                email: 'cancel-guest@example.test',
                phone: '+84000000000',
            },
            reviewedTotalVnd: '1000000',
            reviewedPolicyVersion: bookingPolicy.version,
        };
        const booking = await createBookingService(database, bookingPolicy).createBooking(
            input,
            randomUUID(),
        );
        return { room, booking, input, start, end };
    }
    function request(
        id: string,
        preview = false,
        token: string | null = readerToken,
        body: unknown = { reason: ' Guest requested cancellation ' },
        origin = 'http://127.0.0.1:5173',
    ) {
        return fetch(
            `${baseUrl}/api/v1/staff/bookings/${id}/${preview ? 'cancellation-preview' : 'cancellation'}`,
            {
                method: preview ? 'GET' : 'POST',
                headers: {
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    ...(!preview ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
                },
                ...(!preview ? { body: JSON.stringify(body) } : {}),
            },
        );
    }
    async function unchanged(id: string) {
        const booking = await database.booking.findUniqueOrThrow({
            where: { id },
            include: { nights: true, events: true },
        });
        assert.equal(booking.status, 'CONFIRMED');
        assert.equal(booking.cancelledAt, null);
        assert.ok(booking.nights.every((night) => night.releasedAt === null));
        assert.equal(booking.events.filter((event) => event.eventType === 'CANCELLED').length, 0);
    }
    async function wait(locker: pg.Client, fragment: string, count: number) {
        const deadline = Date.now() + 2000;
        while (Date.now() < deadline) {
            await locker.query('SELECT pg_stat_clear_snapshot()');
            const result = await locker.query<{ count: string }>(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1",
                [`%${fragment}%`],
            );
            if (Number(result.rows[0].count) === count) return;
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.fail('The competing operation must wait on the expected database lock.');
    }
    try {
        await context.test(
            'cancellation policy excludes the exact deadline and already cancelled stays',
            () => {
                const deadline = new Date('2027-01-01T11:00:00Z');
                assert.equal(
                    cancellationDecision('CONFIRMED', deadline, new Date(deadline.getTime() - 1))
                        .canCancel,
                    true,
                );
                assert.deepEqual(cancellationDecision('CONFIRMED', deadline, deadline), {
                    canCancel: false,
                    unavailableReason: 'DEADLINE_PASSED',
                });
                assert.equal(
                    cancellationDecision('CONFIRMED', deadline, new Date(deadline.getTime() + 1))
                        .canCancel,
                    false,
                );
                assert.equal(
                    cancellationDecision('CANCELLED', deadline, deadline).unavailableReason,
                    'ALREADY_CANCELLED',
                );
            },
        );
        await context.test(
            'preview does not release inventory and cancellation releases every night once with its verified actor',
            async () => {
                const { room, booking } = await fixture();
                const before = await database.booking.findUniqueOrThrow({
                    where: { id: booking.bookingId },
                });
                for (const token of [readerToken, adminToken]) {
                    const response = await request(booking.bookingId, true, token);
                    assert.equal(response.status, 200);
                    assert.equal(response.headers.get('cache-control'), 'no-store');
                    const preview = (await response.json()).data;
                    assert.equal(preview.canCancel, true);
                    assert.equal(preview.nightsToRelease, 2);
                    assert.equal(preview.deadlineAt, before.cancellationDeadlineAt.toISOString());
                }
                await unchanged(booking.bookingId);
                await database.roomType.update({
                    where: { id: room.id },
                    data: { isPublished: false, name: 'Changed room name' },
                });
                await database.roomDailyRate.updateMany({
                    where: { roomTypeId: room.id },
                    data: { pricePerNight: 900000 },
                });
                const response = await request(booking.bookingId);
                assert.equal(response.status, 200);
                const receipt = (await response.json()).data;
                const after = await database.booking.findUniqueOrThrow({
                    where: { id: booking.bookingId },
                    include: { nights: true, events: true },
                });
                assert.equal(after.status, 'CANCELLED');
                assert.equal(after.totalVnd, before.totalVnd);
                assert.deepEqual(after.policySnapshot, before.policySnapshot);
                assert.equal(after.roomNameSnapshot, before.roomNameSnapshot);
                assert.ok(
                    after.nights.every(
                        (night) =>
                            night.releasedAt?.toISOString() === receipt.cancelledAt &&
                            night.priceVnd === 500000,
                    ),
                );
                const event = after.events.find((event) => event.eventType === 'CANCELLED');
                assert.equal(event?.staffUserId, reader.id);
                assert.equal(event?.reason, 'Guest requested cancellation');
                assert.equal(event?.createdAt.toISOString(), receipt.cancelledAt);
                await database.booking.update({
                    where: { id: booking.bookingId },
                    data: { cancellationDeadlineAt: new Date(0) },
                });
                const replay = await request(booking.bookingId, false, adminToken, {
                    reason: 'Different replay reason',
                });
                assert.deepEqual((await replay.json()).data, receipt);
                assert.equal(
                    await database.bookingEvent.count({
                        where: { bookingId: booking.bookingId, eventType: 'CANCELLED' },
                    }),
                    1,
                );
                assert.equal(
                    (await service.preview(booking.bookingId)).unavailableReason,
                    'ALREADY_CANCELLED',
                );
            },
        );
        await context.test(
            'unauthenticated, invalid and cross-origin requests cannot cancel bookings',
            async () => {
                const { booking } = await fixture();
                assert.equal((await request(booking.bookingId, true, null)).status, 401);
                assert.equal((await request(booking.bookingId, false, null)).status, 401);
                for (const body of [
                    {},
                    { reason: ' ' },
                    { reason: 'x'.repeat(501) },
                    { reason: 123 },
                    { reason: 'Test', staffUserId: admin.id },
                    { reason: 'Test', status: 'CANCELLED' },
                ])
                    assert.equal(
                        (await request(booking.bookingId, false, readerToken, body)).status,
                        422,
                    );
                assert.equal(
                    (
                        await request(
                            booking.bookingId,
                            false,
                            readerToken,
                            { reason: 'Test' },
                            'https://attacker.example',
                        )
                    ).status,
                    403,
                );
                assert.equal((await request('invalid-id')).status, 422);
                assert.equal((await request(randomUUID())).status, 404);
                const jsonless = await fetch(
                    `${baseUrl}/api/v1/staff/bookings/${booking.bookingId}/cancellation`,
                    {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${readerToken}`,
                            Origin: 'http://127.0.0.1:5173',
                            'Content-Type': 'text/plain',
                        },
                        body: 'reason=test',
                    },
                );
                assert.equal(jsonless.status, 415);
                await unchanged(booking.bookingId);
            },
        );
        await context.test(
            'both roles respect the saved deadline and rejected policy checks change nothing',
            async () => {
                const { booking } = await fixture();
                await database.booking.update({
                    where: { id: booking.bookingId },
                    data: { cancellationDeadlineAt: new Date(0) },
                });
                assert.equal(
                    (await service.preview(booking.bookingId)).unavailableReason,
                    'DEADLINE_PASSED',
                );
                for (const token of [readerToken, adminToken]) {
                    const response = await request(booking.bookingId, false, token);
                    assert.equal(response.status, 409);
                    assert.equal((await response.json()).code, 'CANCELLATION_DEADLINE_PASSED');
                }
                await unchanged(booking.bookingId);
            },
        );
        await context.test(
            'concurrent repeated cancellations return one result and append only one event',
            async () => {
                const { booking } = await fixture();
                const results = await Promise.all([
                    service.cancel(booking.bookingId, 'First attempt', reader.id),
                    second.cancel(booking.bookingId, 'Second attempt', admin.id),
                ]);
                assert.deepEqual(results[0], results[1]);
                assert.equal(
                    await database.bookingEvent.count({
                        where: { bookingId: booking.bookingId, eventType: 'CANCELLED' },
                    }),
                    1,
                );
                assert.equal(
                    await database.bookingNight.count({
                        where: { bookingId: booking.bookingId, releasedAt: null },
                    }),
                    0,
                );
            },
        );
        await context.test(
            'cancellation releases the final room before a waiting booking checks capacity',
            async () => {
                const { booking, room, input } = await fixture();
                const locker = new pg.Client({ connectionString: url });
                await locker.connect();
                let cancelled: Promise<PromiseSettledResult<unknown>[]> | undefined;
                let created: Promise<PromiseSettledResult<unknown>[]> | undefined;
                try {
                    await locker.query('BEGIN');
                    await locker.query(
                        'SELECT * FROM room_inventory_days WHERE room_type_id=$1 ORDER BY stay_date FOR UPDATE',
                        [room.id],
                    );
                    cancelled = Promise.allSettled([
                        service.cancel(booking.bookingId, 'Race fixture', reader.id),
                    ]);
                    await wait(locker, 'SELECT stay_date FROM room_inventory_days', 1);
                    created = Promise.allSettled([
                        createBookingService(other, bookingPolicy).createBooking(
                            input,
                            randomUUID(),
                        ),
                    ]);
                    await wait(locker, 'room_inventory_days', 2);
                    await locker.query('COMMIT');
                    assert.equal((await cancelled)[0].status, 'fulfilled');
                    assert.equal((await created)[0].status, 'fulfilled');
                    for (const date of getStayDates(input.checkIn, input.checkOut))
                        assert.equal(
                            await database.bookingNight.count({
                                where: {
                                    roomTypeId: room.id,
                                    stayDate: toCalendarDate(date),
                                    releasedAt: null,
                                },
                            }),
                            1,
                        );
                } finally {
                    await locker.query('ROLLBACK').catch(() => undefined);
                    await cancelled;
                    await created;
                    await locker.end();
                }
            },
        );
        for (const adminFirst of [true, false]) {
            await context.test(
                `cancellation and inventory edits share the parent lock with ${adminFirst ? 'admin' : 'cancellation'} first`,
                async () => {
                    const { booking, room, start, end } = await fixture();
                    const locker = new pg.Client({ connectionString: url });
                    await locker.connect();
                    const pending: Promise<unknown>[] = [];
                    try {
                        await locker.query('BEGIN');
                        await locker.query('SELECT id FROM room_types WHERE id=$1 FOR UPDATE', [
                            room.id,
                        ]);
                        const cancel = () =>
                            service.cancel(booking.bookingId, 'Inventory race fixture', reader.id);
                        const edit = () =>
                            createStaffCalendarService(other).update(
                                room.id,
                                {
                                    start,
                                    end,
                                    allotment: 0,
                                    blocked: 0,
                                    stopSell: false,
                                    pricePerNight: 500000,
                                    expectedVersion: 1,
                                },
                                admin.id,
                            );
                        pending.push(adminFirst ? edit() : cancel());
                        const first = Promise.allSettled(pending);
                        await wait(locker, 'SELECT id FROM room_types WHERE id', 1);
                        pending.push(adminFirst ? cancel() : edit());
                        const all = Promise.allSettled(pending);
                        await wait(locker, 'SELECT id FROM room_types WHERE id', 2);
                        await locker.query('COMMIT');
                        await first;
                        const results = await all;
                        if (adminFirst) {
                            assert.equal(results[0].status, 'rejected');
                            if (results[0].status === 'rejected')
                                assert.equal(results[0].reason.code, 'INVENTORY_IN_USE');
                        } else assert.equal(results[1].status, 'fulfilled');
                        assert.equal(results[adminFirst ? 1 : 0].status, 'fulfilled');
                        assert.equal(
                            await database.bookingNight.count({
                                where: { bookingId: booking.bookingId, releasedAt: null },
                            }),
                            0,
                        );
                    } finally {
                        await locker.query('ROLLBACK').catch(() => undefined);
                        await Promise.allSettled(pending);
                        await locker.end();
                    }
                },
            );
        }
        await context.test(
            'deadline is rechecked using database time after waiting for nightly locks',
            async () => {
                const { booking, room } = await fixture();
                const locker = new pg.Client({ connectionString: url });
                await locker.connect();
                let result: Promise<PromiseSettledResult<unknown>[]> | undefined;
                try {
                    await locker.query('BEGIN');
                    await locker.query(
                        'SELECT * FROM room_inventory_days WHERE room_type_id=$1 ORDER BY stay_date FOR UPDATE',
                        [room.id],
                    );
                    await database.$executeRaw`UPDATE bookings SET cancellation_deadline_at = clock_timestamp() + interval '400 milliseconds' WHERE id = ${booking.bookingId}::uuid`;
                    result = Promise.allSettled([
                        service.cancel(booking.bookingId, 'Expiry race fixture', reader.id),
                    ]);
                    await wait(locker, 'SELECT stay_date FROM room_inventory_days', 1);
                    await locker.query('SELECT pg_sleep(0.45)');
                    await locker.query('COMMIT');
                    const outcome = (await result)[0];
                    assert.equal(outcome.status, 'rejected');
                    if (outcome.status === 'rejected')
                        assert.equal(outcome.reason.code, 'CANCELLATION_DEADLINE_PASSED');
                    await unchanged(booking.bookingId);
                } finally {
                    await locker.query('ROLLBACK').catch(() => undefined);
                    await result;
                    await locker.end();
                }
            },
        );
        await context.test('event failure rolls back status and every released night', async () => {
            const { booking } = await fixture();
            const pool = new pg.Pool({ connectionString: url, max: 1 });
            try {
                // UUID is generated by the fixture, never request input. This constraint exists only in the disposable test DB.
                await pool.query(
                    `ALTER TABLE booking_events ADD CONSTRAINT cancellation_test_failure CHECK (booking_id <> '${booking.bookingId}'::uuid OR event_type <> 'CANCELLED')`,
                );
                await assert.rejects(
                    service.cancel(booking.bookingId, 'Failure fixture', reader.id),
                );
                await unchanged(booking.bookingId);
            } finally {
                await pool.query(
                    'ALTER TABLE booking_events DROP CONSTRAINT IF EXISTS cancellation_test_failure',
                );
                await pool.end();
            }
        });
        await context.test(
            'inconsistent allocations reject cancellation rather than partially releasing inventory',
            async () => {
                const { booking } = await fixture();
                const night = await database.bookingNight.findFirstOrThrow({
                    where: { bookingId: booking.bookingId },
                });
                await database.bookingNight.update({
                    where: {
                        bookingId_stayDate_roomPosition: {
                            roomPosition: 1,
                            bookingId: night.bookingId,
                            stayDate: night.stayDate,
                        },
                    },
                    data: { releasedAt: new Date() },
                });
                await assert.rejects(
                    service.cancel(booking.bookingId, 'Corrupt fixture', reader.id),
                    { code: 'BOOKING_ALLOCATION_CONFLICT' },
                );
                assert.equal(
                    (await database.booking.findUniqueOrThrow({ where: { id: booking.bookingId } }))
                        .status,
                    'CONFIRMED',
                );
                assert.equal(
                    await database.bookingNight.count({
                        where: { bookingId: booking.bookingId, releasedAt: null },
                    }),
                    1,
                );
            },
        );
        await context.test(
            'disabled staff are rejected by HTTP and rechecked inside cancellation transactions',
            async () => {
                const { booking } = await fixture();
                await database.staffUser.update({
                    where: { id: reader.id },
                    data: { isActive: false },
                });
                assert.equal((await request(booking.bookingId, true)).status, 401);
                assert.equal((await request(booking.bookingId)).status, 401);
                await assert.rejects(
                    service.cancel(booking.bookingId, 'Disabled staff fixture', reader.id),
                    { status: 401 },
                );
                await unchanged(booking.bookingId);
            },
        );
    } finally {
        await other.$disconnect();
    }
}
