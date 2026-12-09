import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import express from 'express';
import { hash } from 'argon2';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createGuestBookingsRouter } from '../../src/modules/bookings/guest-bookings.routes.js';
import { createGuestBookingsService } from '../../src/modules/bookings/guest-bookings.service.js';
import { createBookingAccessService } from '../../src/modules/bookings/booking-access.service.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { createStaffCancellationService } from '../../src/modules/bookings/staff-cancellation.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import {
    addCalendarDays,
    getPropertyDate,
    getStayDates,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

export async function runGuestCancellationChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    rootUrl: string,
) {
    const other = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 3 }) });
    const service = createGuestBookingsService(database);
    const second = createGuestBookingsService(other);
    const access = createBookingAccessService(database);
    const origin = 'http://127.0.0.1:5173';
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use(
        '/bookings',
        createGuestBookingsRouter(database, randomBytes(48).toString('hex'), origin),
    );
    app.use(errorHandler);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/bookings`;
    const staff = await database.staffUser.create({
        data: {
            normalizedEmail: `guest-cancel-${randomUUID()}@example.test`,
            passwordHash: await hash('Fictional-guest-cancel-2027'),
            role: 'ADMIN',
        },
    });
    async function fixture() {
        const room = await database.roomType.create({
            data: {
                slug: `guest-cancel-${randomUUID()}`,
                name: 'Accepted Guest Room',
                description: 'Fictional guest cancellation fixture.',
                pricePerNight: 500000,
                maxGuests: 2,
                isPublished: true,
            },
        });
        const checkIn = addCalendarDays(getPropertyDate(), 40);
        const checkOut = addCalendarDays(checkIn, 2);
        for (const date of getStayDates(checkIn, checkOut)) {
            const key = { roomTypeId: room.id, stayDate: toCalendarDate(date) };
            await database.roomInventoryDay.create({ data: { ...key, allotment: 1 } });
            await database.roomDailyRate.create({ data: { ...key, pricePerNight: 500000 } });
        }
        const input = {
            roomTypeId: room.id,
            checkIn,
            checkOut,
            guests: 2,
            guest: {
                name: 'Fictional Guest',
                email: 'guest-cancel@example.test',
                phone: '+84000000000',
            },
            reviewedTotalVnd: '1000000',
            reviewedPolicyVersion: bookingPolicy.version,
        };
        const booking = await createBookingService(database, bookingPolicy).createBooking(
            input,
            randomUUID(),
        );
        const verification = await access.issueVerification(booking.bookingId);
        const session = await access.exchangeVerification(verification.token);
        return {
            room,
            booking,
            input,
            checkIn,
            checkOut,
            token: session.token,
            verificationToken: verification.token,
        };
    }
    let ip = 1;
    function request(
        id: string,
        token?: string,
        preview = false,
        body: unknown = {},
        requestOrigin = origin,
        clientIp = `198.51.100.${ip++}`,
    ) {
        return fetch(`${base}/${id}/${preview ? 'cancellation-preview' : 'cancellation'}`, {
            method: preview ? 'GET' : 'POST',
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...(!preview ? { 'Content-Type': 'application/json', Origin: requestOrigin } : {}),
                'X-Forwarded-For': clientIp,
            },
            ...(!preview ? { body: JSON.stringify(body) } : {}),
        });
    }
    async function unchanged(id: string) {
        const booking = await database.booking.findUniqueOrThrow({
            where: { id },
            include: { nights: true, events: true, outboxEvents: true },
        });
        assert.equal(booking.status, 'CONFIRMED');
        assert.equal(booking.cancelledAt, null);
        assert.ok(booking.nights.every((night) => night.releasedAt === null));
        assert.equal(booking.events.filter((event) => event.eventType === 'CANCELLED').length, 0);
        assert.equal(
            booking.outboxEvents.filter((event) => event.eventType === 'BOOKING_CANCELLED').length,
            0,
        );
    }
    async function waitForLock(client: pg.Client, fragment: string, count = 1) {
        const deadline = Date.now() + 2000;
        while (Date.now() < deadline) {
            await client.query('SELECT pg_stat_clear_snapshot()');
            const result = await client.query<{ count: string }>(
                "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE $1",
                [`%${fragment}%`],
            );
            if (Number(result.rows[0].count) === count) return;
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.fail('The cancellation must wait on the expected database lock.');
    }
    try {
        await context.test(
            'preview is read-only; cancellation releases all nights once and records a verified guest actor',
            async () => {
                const f = await fixture();
                const original = await database.booking.findUniqueOrThrow({
                    where: { id: f.booking.bookingId },
                });
                const preview = await request(f.booking.bookingId, f.token, true);
                assert.equal(preview.status, 200);
                assert.equal((await preview.json()).data.nightsToRelease, 2);
                await unchanged(f.booking.bookingId);
                const response = await request(f.booking.bookingId, f.token);
                assert.equal(response.status, 200);
                assert.equal(response.headers.get('cache-control'), 'no-store');
                const receipt = (await response.json()).data;
                assert.equal(receipt.status, 'CANCELLED');
                const replay = await request(f.booking.bookingId, f.token);
                assert.deepEqual((await replay.json()).data, receipt);
                const booking = await database.booking.findUniqueOrThrow({
                    where: { id: f.booking.bookingId },
                    include: { nights: true, events: true, outboxEvents: true },
                });
                assert.ok(
                    booking.nights.every(
                        (night) => night.releasedAt?.toISOString() === receipt.cancelledAt,
                    ),
                );
                assert.equal(booking.totalVnd, original.totalVnd);
                assert.deepEqual(booking.policySnapshot, original.policySnapshot);
                assert.equal(booking.roomNameSnapshot, original.roomNameSnapshot);
                const cancellations = booking.events.filter(
                    (event) => event.eventType === 'CANCELLED',
                );
                assert.equal(cancellations.length, 1);
                assert.equal(cancellations[0].staffUserId, null);
                assert.equal(cancellations[0].reason, 'Cancelled by verified guest.');
                assert.equal(
                    booking.outboxEvents.filter((event) => event.eventType === 'BOOKING_CANCELLED')
                        .length,
                    1,
                );
                assert.ok(
                    (
                        await database.roomInventoryDay.findMany({
                            where: { roomTypeId: f.room.id },
                        })
                    ).every((day) => day.allotment === 1),
                );
                assert.equal(
                    (await service.cancellationPreview(f.booking.bookingId, f.token))
                        .unavailableReason,
                    'ALREADY_CANCELLED',
                );
            },
        );
        await context.test(
            'missing, cross-booking, verification and revoked credentials cannot cancel or preview',
            async () => {
                const f = await fixture();
                const another = await fixture();
                for (const token of [
                    undefined,
                    f.verificationToken,
                    another.token,
                    'bm1_' + 'a'.repeat(43),
                ]) {
                    assert.equal((await request(f.booking.bookingId, token)).status, 401);
                    assert.equal((await request(f.booking.bookingId, token, true)).status, 401);
                }
                assert.equal((await request(randomUUID(), f.token)).status, 401);
                await access.revokeManagement(f.token);
                assert.equal((await request(f.booking.bookingId, f.token)).status, 401);
                await unchanged(f.booking.bookingId);
            },
        );
        await context.test(
            'Origin, input and rate-limit boundaries prevent forged cancellation actions',
            async () => {
                const f = await fixture();
                assert.equal(
                    (
                        await request(
                            f.booking.bookingId,
                            f.token,
                            false,
                            {},
                            'https://foreign.example',
                        )
                    ).status,
                    403,
                );
                for (const body of [
                    { staffUserId: staff.id },
                    { status: 'CANCELLED' },
                    { reason: 'Pretend staff' },
                    { releaseCount: 10 },
                    [],
                ])
                    assert.equal(
                        (await request(f.booking.bookingId, f.token, false, body)).status,
                        422,
                    );
                assert.equal(
                    (await request(f.booking.bookingId, f.token, false, null)).status,
                    400,
                );
                assert.equal((await request('not-a-uuid', f.token)).status, 422);
                await unchanged(f.booking.bookingId);
                assert.equal(
                    (
                        await fetch(
                            `${rootUrl}/api/v1/bookings/${f.booking.bookingId}/cancellation`,
                            {
                                method: 'POST',
                                headers: {
                                    Authorization: `Bearer ${f.token}`,
                                    'Content-Type': 'application/json',
                                    Origin: origin,
                                },
                                body: '{}',
                            },
                        )
                    ).status,
                    404,
                );
                for (let index = 0; index < 20; index++)
                    assert.equal(
                        (
                            await request(
                                f.booking.bookingId,
                                f.token,
                                false,
                                {},
                                origin,
                                '203.0.113.230',
                            )
                        ).status,
                        200,
                    );
                const blocked = await request(
                    f.booking.bookingId,
                    f.token,
                    false,
                    {},
                    origin,
                    '203.0.113.230',
                );
                assert.equal(blocked.status, 429);
                assert.equal(blocked.headers.get('retry-after'), '900');
            },
        );
        await context.test(
            'guest and staff racing to cancel append one event and one cancellation notification',
            async () => {
                const f = await fixture();
                const results = await Promise.all([
                    service.cancel(f.booking.bookingId, f.token),
                    createStaffCancellationService(other).cancel(
                        f.booking.bookingId,
                        'Staff race',
                        staff.id,
                    ),
                    second.cancel(f.booking.bookingId, f.token),
                ]);
                assert.deepEqual(results[0], results[1]);
                assert.deepEqual(results[0], results[2]);
                assert.equal(
                    await database.bookingEvent.count({
                        where: { bookingId: f.booking.bookingId, eventType: 'CANCELLED' },
                    }),
                    1,
                );
                assert.equal(
                    await database.outboxEvent.count({
                        where: { bookingId: f.booking.bookingId, eventType: 'BOOKING_CANCELLED' },
                    }),
                    1,
                );
            },
        );
        for (const mode of ['revoked-parent', 'expired-night', 'expired-grant'] as const) {
            await context.test(
                `guest authority is rechecked after waiting for ${mode} locks`,
                async () => {
                    const f = await fixture();
                    const locker = new pg.Client({ connectionString: url });
                    await locker.connect();
                    let pending: Promise<PromiseSettledResult<unknown>[]> | undefined;
                    try {
                        await locker.query('BEGIN');
                        if (mode === 'revoked-parent')
                            await locker.query('SELECT id FROM room_types WHERE id=$1 FOR UPDATE', [
                                f.room.id,
                            ]);
                        else if (mode === 'expired-night')
                            await locker.query(
                                'SELECT stay_date FROM room_inventory_days WHERE room_type_id=$1 FOR UPDATE',
                                [f.room.id],
                            );
                        else
                            await locker.query(
                                "SELECT id FROM booking_access_grants WHERE booking_id=$1 AND kind='MANAGEMENT' FOR UPDATE",
                                [f.booking.bookingId],
                            );
                        pending = Promise.allSettled([
                            service.cancel(f.booking.bookingId, f.token),
                        ]);
                        await waitForLock(
                            locker,
                            mode === 'revoked-parent'
                                ? 'SELECT id FROM room_types'
                                : mode === 'expired-night'
                                  ? 'room_inventory_days'
                                  : 'booking_access_grants',
                        );
                        if (mode === 'revoked-parent') await access.revokeManagement(f.token);
                        else
                            await locker.query(
                                "UPDATE booking_access_grants SET created_at=clock_timestamp()-INTERVAL '20 minutes',expires_at=clock_timestamp()-INTERVAL '5 minutes' WHERE booking_id=$1 AND kind='MANAGEMENT'",
                                [f.booking.bookingId],
                            );
                        await locker.query('COMMIT');
                        const [result] = await pending;
                        assert.equal(result.status, 'rejected');
                        if (result.status === 'rejected')
                            assert.equal(result.reason.code, 'BOOKING_ACCESS_DENIED');
                        await unchanged(f.booking.bookingId);
                    } finally {
                        await locker.query('ROLLBACK').catch(() => undefined);
                        if (pending) await pending;
                        await locker.end();
                    }
                },
            );
        }
        await context.test(
            'accepted deadline is rechecked after nightly-lock waits, regardless of an earlier preview',
            async () => {
                const f = await fixture();
                const locker = new pg.Client({ connectionString: url });
                await locker.connect();
                let pending: Promise<PromiseSettledResult<unknown>[]> | undefined;
                try {
                    await database.$executeRaw`UPDATE bookings SET cancellation_deadline_at=clock_timestamp()+INTERVAL '1 second' WHERE id=${f.booking.bookingId}::uuid`;
                    assert.equal(
                        (await service.cancellationPreview(f.booking.bookingId, f.token)).canCancel,
                        true,
                    );
                    await locker.query('BEGIN');
                    await locker.query(
                        'SELECT stay_date FROM room_inventory_days WHERE room_type_id=$1 FOR UPDATE',
                        [f.room.id],
                    );
                    pending = Promise.allSettled([service.cancel(f.booking.bookingId, f.token)]);
                    await waitForLock(locker, 'room_inventory_days');
                    await locker.query('SELECT pg_sleep(1.05)');
                    await locker.query('COMMIT');
                    const [result] = await pending;
                    assert.equal(result.status, 'rejected');
                    if (result.status === 'rejected')
                        assert.equal(result.reason.code, 'CANCELLATION_DEADLINE_PASSED');
                    await unchanged(f.booking.bookingId);
                } finally {
                    await locker.query('ROLLBACK').catch(() => undefined);
                    if (pending) await pending;
                    await locker.end();
                }
            },
        );
        await context.test(
            'a cancellation-notification failure rolls back status, history and every released night',
            async () => {
                const f = await fixture();
                const pool = new pg.Pool({ connectionString: url, max: 1 });
                try {
                    await pool.query(
                        `ALTER TABLE outbox_events ADD CONSTRAINT guest_cancel_outbox_failure CHECK (booking_id <> '${f.booking.bookingId}'::uuid OR event_type <> 'BOOKING_CANCELLED')`,
                    );
                    await assert.rejects(service.cancel(f.booking.bookingId, f.token));
                    await unchanged(f.booking.bookingId);
                } finally {
                    await pool.query(
                        'ALTER TABLE outbox_events DROP CONSTRAINT IF EXISTS guest_cancel_outbox_failure',
                    );
                    await pool.end();
                }
            },
        );
        await context.test(
            'guest cancellation makes the final room available to a waiting new booking',
            async () => {
                const f = await fixture();
                const locker = new pg.Client({ connectionString: url });
                await locker.connect();
                let cancelled: Promise<PromiseSettledResult<unknown>[]> | undefined;
                let created: Promise<PromiseSettledResult<unknown>[]> | undefined;
                try {
                    await locker.query('BEGIN');
                    await locker.query(
                        'SELECT stay_date FROM room_inventory_days WHERE room_type_id=$1 FOR UPDATE',
                        [f.room.id],
                    );
                    cancelled = Promise.allSettled([service.cancel(f.booking.bookingId, f.token)]);
                    await waitForLock(locker, 'room_inventory_days');
                    created = Promise.allSettled([
                        createBookingService(other, bookingPolicy).createBooking(
                            f.input,
                            randomUUID(),
                        ),
                    ]);
                    await waitForLock(locker, 'room_inventory_days', 2);
                    await locker.query('COMMIT');
                    assert.equal((await cancelled)[0].status, 'fulfilled');
                    assert.equal((await created)[0].status, 'fulfilled');
                    for (const date of getStayDates(f.checkIn, f.checkOut))
                        assert.equal(
                            await database.bookingNight.count({
                                where: {
                                    roomTypeId: f.room.id,
                                    stayDate: toCalendarDate(date),
                                    releasedAt: null,
                                },
                            }),
                            1,
                        );
                } finally {
                    await locker.query('ROLLBACK').catch(() => undefined);
                    if (cancelled) await cancelled;
                    if (created) await created;
                    await locker.end();
                }
            },
        );
    } finally {
        await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
        );
        await other.$disconnect();
    }
}
