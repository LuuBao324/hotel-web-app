import { hash } from 'argon2';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import { createStaffCancellationService } from '../../src/modules/bookings/staff-cancellation.service.js';
import { createNotificationWorker } from '../../src/modules/notifications/notification-worker.js';
import { createOutboxService } from '../../src/modules/notifications/outbox.service.js';
import { createLocalMailbox } from '../../src/modules/notifications/local-mailbox.js';
import { loadNotificationMessage } from '../../src/modules/notifications/notification-message.js';
import {
    addCalendarDays,
    getPropertyDate,
    getStayDates,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

export async function runNotificationChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
) {
    const directory = await mkdtemp(join(tmpdir(), 'hotel-notifications-'));
    const other = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 2 }) });
    const pool = new pg.Pool({ connectionString: url, max: 1 });
    const store = createOutboxService(database);
    const mailbox = createLocalMailbox(directory);
    const worker = createNotificationWorker(database, mailbox);
    const bookingService = createBookingService(database, bookingPolicy);
    const owned: string[] = [];
    const admin = await database.staffUser.create({
        data: {
            normalizedEmail: `notification-${randomUUID()}@example.test`,
            role: 'ADMIN',
            passwordHash: await hash('Fictional-notification-fixture-2027'),
        },
    });
    async function fixture() {
        const room = await database.roomType.create({
            data: {
                slug: `outbox-${randomUUID()}`,
                name: 'Accepted Outbox Room',
                description: 'Fictional notification test room.',
                maxGuests: 2,
                pricePerNight: 500000,
                isPublished: true,
            },
        });
        const checkIn = addCalendarDays(getPropertyDate(), 90);
        const checkOut = addCalendarDays(checkIn, 2);
        for (const date of getStayDates(checkIn, checkOut)) {
            const key = { roomTypeId: room.id, stayDate: toCalendarDate(date) };
            await database.roomInventoryDay.create({ data: { ...key, allotment: 3 } });
            await database.roomDailyRate.create({ data: { ...key, pricePerNight: 500000 } });
        }
        const input = {
            roomTypeId: room.id,
            checkIn,
            checkOut,
            guests: 2,
            guest: {
                name: 'Fictional Outbox Guest',
                email: 'outbox-guest@example.test',
                phone: '+84000000000',
            },
            reviewedTotalVnd: '1000000',
            reviewedPolicyVersion: bookingPolicy.version,
        };
        const key = randomUUID();
        const booking = await bookingService.createBooking(input, key);
        owned.push(booking.bookingId);

        return { room, booking, input, key };
    }
    async function check(name: string, action: (test: TestContext) => Promise<void>) {
        await context.test(name, async (test) => {
            // Only this suite's fictional events in its disposable database are cleared between cases.
            await database.outboxEvent.deleteMany({ where: { bookingId: { in: owned } } });
            await action(test);
        });
    }
    try {
        await check(
            'database timestamps keep scheduling and cancellation correct when the application clock is ahead',
            async (test) => {
                test.mock.timers.enable({ apis: ['Date'], now: Date.now() + 120000 });
                try {
                    const f = await fixture();
                    const booking = await database.booking.findUniqueOrThrow({
                        where: { id: f.booking.bookingId },
                    });
                    const event = await database.outboxEvent.findFirstOrThrow({
                        where: { bookingId: f.booking.bookingId },
                    });
                    assert.ok(booking.createdAt.getTime() < Date.now() - 60000);
                    assert.ok(event.availableAt.getTime() < Date.now() - 60000);
                    assert.equal(await worker.processOne(), 'processed');
                    await createStaffCancellationService(database).cancel(
                        f.booking.bookingId,
                        'Clock skew fixture',
                        admin.id,
                    );
                    assert.equal(await worker.processOne(), 'processed');
                } finally {
                    test.mock.timers.reset();
                }
            },
        );
        await check(
            'booking creation and cancellation persist one identifier-only intent per logical event',
            async () => {
                const f = await fixture();
                assert.deepEqual(await bookingService.createBooking(f.input, f.key), f.booking);
                const event = await database.outboxEvent.findFirstOrThrow({
                    where: { bookingId: f.booking.bookingId },
                });
                assert.equal(event.eventType, 'BOOKING_CONFIRMED');
                assert.equal(event.attemptCount, 0);
                assert.equal(event.processedAt, null);
                assert.ok(!JSON.stringify(event).includes(f.input.guest.email));
                const cancel = createStaffCancellationService(database);
                await cancel.cancel(f.booking.bookingId, 'Notification test fixture', admin.id);
                await cancel.cancel(f.booking.bookingId, 'Repeated fixture', admin.id);
                assert.equal(
                    await database.outboxEvent.count({ where: { bookingId: f.booking.bookingId } }),
                    2,
                );
                await assert.rejects(
                    database.outboxEvent.create({
                        data: { bookingId: f.booking.bookingId, eventType: 'BOOKING_CONFIRMED' },
                    }),
                    { code: 'P2002' },
                );
            },
        );
        await check(
            'an outbox insertion failure rolls back booking creation and its idempotency key',
            async () => {
                const f = await fixture();
                const key = randomUUID();
                try {
                    await pool.query(
                        "ALTER TABLE outbox_events ADD CONSTRAINT outbox_test_failure CHECK (event_type <> 'BOOKING_CONFIRMED') NOT VALID",
                    );
                    await assert.rejects(bookingService.createBooking(f.input, key));
                    assert.equal(
                        await database.booking.count({ where: { roomTypeId: f.room.id } }),
                        1,
                    );
                    assert.equal(
                        await database.bookingNight.count({ where: { roomTypeId: f.room.id } }),
                        2,
                    );
                    assert.equal(
                        await database.idempotencyRequest.count({ where: { idempotencyKey: key } }),
                        0,
                    );
                    assert.equal(
                        await database.outboxEvent.count({
                            where: { bookingId: f.booking.bookingId },
                        }),
                        1,
                    );
                } finally {
                    await pool.query(
                        'ALTER TABLE outbox_events DROP CONSTRAINT IF EXISTS outbox_test_failure',
                    );
                }
            },
        );
        await check(
            'an outbox insertion failure rolls back cancellation, releases and history',
            async () => {
                const f = await fixture();
                try {
                    await pool.query(
                        "ALTER TABLE outbox_events ADD CONSTRAINT outbox_test_failure CHECK (event_type <> 'BOOKING_CANCELLED') NOT VALID",
                    );
                    await assert.rejects(
                        createStaffCancellationService(database).cancel(
                            f.booking.bookingId,
                            'Failed intent fixture',
                            admin.id,
                        ),
                    );
                    assert.equal(
                        (
                            await database.booking.findUniqueOrThrow({
                                where: { id: f.booking.bookingId },
                            })
                        ).status,
                        'CONFIRMED',
                    );
                    assert.equal(
                        await database.bookingNight.count({
                            where: { bookingId: f.booking.bookingId, releasedAt: null },
                        }),
                        2,
                    );
                    assert.equal(
                        await database.bookingEvent.count({
                            where: { bookingId: f.booking.bookingId, eventType: 'CANCELLED' },
                        }),
                        0,
                    );
                    assert.equal(
                        await database.outboxEvent.count({
                            where: { bookingId: f.booking.bookingId },
                        }),
                        1,
                    );
                } finally {
                    await pool.query(
                        'ALTER TABLE outbox_events DROP CONSTRAINT IF EXISTS outbox_test_failure',
                    );
                }
            },
        );
        await check(
            'independent workers claim different events without holding locks during delivery',
            async () => {
                await fixture();
                await fixture();
                const claims = await Promise.all([
                    store.claim(),
                    createOutboxService(other).claim(),
                ]);
                assert.ok(claims[0]);
                assert.ok(claims[1]);
                assert.notEqual(claims[0].id, claims[1].id);
                assert.equal(await store.claim(), null);
                for (const claim of claims) {
                    assert.ok(claim);
                    assert.equal(claim.attemptCount, 1);
                    assert.ok(claim.leaseExpiresAt);
                }
                // A separate pool can lock a claimed event immediately: the claim transaction is committed.
                const client = await pool.connect();
                try {
                    await client.query('BEGIN');
                    await client.query(
                        'SELECT id FROM outbox_events WHERE id=$1 FOR UPDATE NOWAIT',
                        [claims[0].id],
                    );
                    await client.query('ROLLBACK');
                } finally {
                    client.release();
                }
            },
        );
        await check(
            'confirmation must complete before the same booking cancellation can be claimed',
            async () => {
                const f = await fixture();
                await createStaffCancellationService(database).cancel(
                    f.booking.bookingId,
                    'Ordered notification fixture',
                    admin.id,
                );
                const confirmation = await store.claim();
                assert.ok(confirmation);
                assert.equal(confirmation.eventType, 'BOOKING_CONFIRMED');
                assert.equal(await createOutboxService(other).claim(), null);
                assert.equal(await store.complete(confirmation.id, confirmation.leaseToken), true);
                const cancellation = await store.claim();
                assert.ok(cancellation);
                assert.equal(cancellation.eventType, 'BOOKING_CANCELLED');
            },
        );
        await check(
            'messages preserve accepted prices and local delivery is idempotent after a lost acknowledgement',
            async () => {
                const f = await fixture();
                const event = await store.claim();
                assert.ok(event);
                await database.roomType.update({
                    where: { id: f.room.id },
                    data: { name: 'Current catalogue name' },
                });
                await database.roomDailyRate.updateMany({
                    where: { roomTypeId: f.room.id },
                    data: { pricePerNight: 999999 },
                });
                const message = await loadNotificationMessage(database, event);
                assert.ok(message.text.includes('Accepted Outbox Room'));
                assert.ok(message.text.includes('Accepted total: 1000000 VND'));
                assert.ok(!message.text.includes('999999'));
                await mailbox(message);
                await createStaffCancellationService(database).cancel(
                    f.booking.bookingId,
                    'Delayed confirmation fixture',
                    admin.id,
                );
                assert.deepEqual(await loadNotificationMessage(database, event), message);
                await database.outboxEvent.update({
                    where: { id: event.id },
                    data: { leaseExpiresAt: new Date(0) },
                });
                assert.equal(await store.complete(event.id, event.leaseToken), false);
                assert.equal(
                    await createNotificationWorker(other, mailbox).processOne(),
                    'processed',
                );
                assert.equal(
                    await store.fail(event.id, event.leaseToken, 'PROCESSING_FAILED', 1),
                    false,
                );
                const files = (await readdir(directory)).filter(
                    (name) => name === `${event.id}.json`,
                );
                assert.equal(files.length, 1);
                assert.equal(
                    await readFile(join(directory, files[0]), 'utf8'),
                    JSON.stringify(message, null, 4) + '\n',
                );
                assert.equal(await worker.processOne(), 'processed'); // The ordered cancellation follows the recovered confirmation.
                assert.equal(await worker.processOne(), 'idle');
            },
        );
        await check(
            'delivery failures keep bookings confirmed, back off, redact errors and stop after five attempts',
            async () => {
                const f = await fixture();
                const failedWorker = createNotificationWorker(database, async () => {
                    throw Error('private-email@example.test secret-token-sentinel');
                });
                for (let attempt = 1; attempt <= 5; attempt++) {
                    assert.equal(await failedWorker.processOne(), 'failed');
                    const event = await database.outboxEvent.findFirstOrThrow({
                        where: { bookingId: f.booking.bookingId },
                    });
                    assert.equal(event.attemptCount, attempt);
                    assert.equal(event.lastErrorCode, 'PROCESSING_FAILED');
                    assert.equal(event.leaseToken, null);
                    assert.equal(event.processedAt, null);
                    assert.ok(event.availableAt.getTime() > Date.now());
                    assert.ok(!JSON.stringify(event).includes('sentinel'));
                    assert.equal(Boolean(event.failedAt), attempt === 5);
                    assert.equal(await failedWorker.processOne(), 'idle');
                    if (attempt < 5)
                        await database.outboxEvent.update({
                            where: { id: event.id },
                            data: { availableAt: new Date(0) },
                        });
                }
                assert.equal(
                    (
                        await database.booking.findUniqueOrThrow({
                            where: { id: f.booking.bookingId },
                        })
                    ).status,
                    'CONFIRMED',
                );
                const event = await database.outboxEvent.findFirstOrThrow({
                    where: { bookingId: f.booking.bookingId },
                });
                assert.equal(await store.retryFailed(event.id), true);
                assert.equal(await worker.processOne(), 'processed');
                assert.equal(await store.retryFailed(event.id), false);
            },
        );
        await check(
            'a crash on the fifth lease is marked failed after expiry rather than becoming stuck',
            async () => {
                const f = await fixture();
                const event = await database.outboxEvent.findFirstOrThrow({
                    where: { bookingId: f.booking.bookingId },
                });
                await database.outboxEvent.update({
                    where: { id: event.id },
                    data: {
                        attemptCount: 5,
                        leaseToken: randomUUID(),
                        leaseExpiresAt: new Date(0),
                    },
                });
                assert.equal(await worker.processOne(), 'failed');
                const failed = await database.outboxEvent.findUniqueOrThrow({
                    where: { id: event.id },
                });
                assert.ok(failed.failedAt);
                assert.equal(failed.lastErrorCode, 'ATTEMPTS_EXHAUSTED');
            },
        );
        await check(
            'local mailbox never overwrites a conflicting delivery or publishes partial files',
            async () => {
                await fixture();
                const event = await store.claim();
                assert.ok(event);
                const message = await loadNotificationMessage(database, event);
                await Promise.all([mailbox(message), mailbox(message)]);
                await assert.rejects(mailbox({ ...message, text: 'Different message' }), {
                    code: 'LOCAL_MESSAGE_CONFLICT',
                });
                assert.equal(
                    JSON.parse(await readFile(join(directory, `${event.id}.json`), 'utf8')).text,
                    message.text,
                );
                await writeFile(
                    join(directory, `${event.id}.json`),
                    'Incomplete pre-existing fixture',
                );
                await assert.rejects(mailbox(message), { code: 'LOCAL_MESSAGE_CONFLICT' });
                assert.ok(!(await readdir(directory)).some((name) => name.endsWith('.tmp')));
            },
        );
    } finally {
        await database.outboxEvent.deleteMany({ where: { bookingId: { in: owned } } });
        await other.$disconnect();
        await pool.end();
        for (const name of await readdir(directory)) await unlink(join(directory, name));
        await rmdir(directory);
    }
}
