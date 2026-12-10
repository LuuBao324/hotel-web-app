import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { hash } from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import { createBookingChangesService } from '../../src/modules/bookings/booking-changes.service.js';
import { createBookingOperationsService } from '../../src/modules/bookings/booking-operations.service.js';
import { createBookingCancellationService } from '../../src/modules/bookings/booking-cancellation.service.js';
import { createStaffBookingsService } from '../../src/modules/bookings/staff-bookings.service.js';
import { createGuestBookingsService } from '../../src/modules/bookings/guest-bookings.service.js';
import { createBookingAccessService } from '../../src/modules/bookings/booking-access.service.js';
import { loadNotificationMessage } from '../../src/modules/notifications/notification-message.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import {
    addCalendarDays,
    getStayDates,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

export async function runBookingChangesChecks(
    context: TestContext,
    db: PrismaClient,
    url: string,
    baseUrl: string,
) {
    const secret = process.env.STAFF_JWT_SECRET;
    assert.ok(secret);
    const password = 'Fictional-booking-amendments-2027';
    const admin = await db.staffUser.create({
        data: {
            normalizedEmail: 'amendments@example.test',
            passwordHash: await hash(password),
            role: 'ADMIN',
        },
    });
    const token = (
        await createIdentityService(db, secret).login(
            { email: admin.normalizedEmail, password },
            'amendment-tests',
        )
    ).accessToken;
    const service = createBookingChangesService(db);
    const otherDb = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 3 }) });
    const other = createBookingChangesService(otherDb);
    const [clock] = await db.$queryRaw<
        { today: string }[]
    >`SELECT (clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS today`;
    async function fixture() {
        const start = addCalendarDays(clock.today, 10);
        const type = await db.roomType.create({
            data: {
                slug: `amendment-${randomUUID()}`,
                name: 'Fictional Amendment Room',
                description: 'Test only.',
                pricePerNight: 1000000,
                maxGuests: 2,
                isPublished: true,
            },
        });
        const days = getStayDates(start, addCalendarDays(start, 6));
        await db.roomInventoryDay.createMany({
            data: days.map((date) => ({
                roomTypeId: type.id,
                stayDate: toCalendarDate(date),
                allotment: 1,
            })),
        });
        await db.roomDailyRate.createMany({
            data: days.map((date) => ({
                roomTypeId: type.id,
                stayDate: toCalendarDate(date),
                pricePerNight: 1000000,
            })),
        });
        const input = {
            roomTypeId: type.id,
            checkIn: start,
            checkOut: addCalendarDays(start, 2),
            guests: 1,
            guest: {
                name: 'Fictional Amendment Guest',
                email: 'amendments@example.test',
                phone: '+84000000000',
            },
            reviewedTotalVnd: '2000000',
            reviewedPolicyVersion: bookingPolicy.version,
        };
        const key = randomUUID();
        const booking = await createBookingService(db, bookingPolicy).createBooking(input, key);
        const id = booking.bookingId;
        const dates = { checkIn: addCalendarDays(start, 1), checkOut: addCalendarDays(start, 4) };
        async function reviewed() {
            const quote = await service.quote(id, dates);
            return {
                ...dates,
                operationId: randomUUID(),
                expectedVersion: quote.expectedVersion,
                reviewedQuoteDigest: quote.quoteDigest,
                guestConfirmed: true as const,
                reason: 'Guest accepted the new dates, prices and policy.',
            };
        }
        return { id, type, start, dates, reviewed, original: input, key };
    }
    function request(
        id: string,
        path: string,
        body: unknown,
        credential: string | null = token,
        origin = 'http://127.0.0.1:5173',
    ) {
        return fetch(`${baseUrl}/api/v1/staff/bookings/${id}/${path}`, {
            method: 'POST',
            headers: {
                ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
                Origin: origin,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        });
    }
    try {
        await context.test(
            'stay-change endpoints require staff, Origin, validated dates and explicit guest acceptance',
            async () => {
                const f = await fixture();
                assert.equal((await request(f.id, 'change-quote', f.dates, null)).status, 401);
                assert.equal(
                    (
                        await request(
                            f.id,
                            'change-quote',
                            f.dates,
                            token,
                            'https://untrusted.example',
                        )
                    ).status,
                    403,
                );
                assert.equal(
                    (await request(f.id, 'change-quote', { ...f.dates, totalVnd: '1' })).status,
                    422,
                );
                assert.equal(
                    (
                        await request(f.id, 'change-quote', {
                            checkIn: '2027-02-30',
                            checkOut: '2027-03-01',
                        })
                    ).status,
                    422,
                );
                assert.equal((await request(f.id, 'change-quote', f.dates)).status, 200);
                const body = await f.reviewed();
                assert.equal(
                    (await request(f.id, 'stay-change', { ...body, guestConfirmed: false })).status,
                    422,
                );
                assert.equal(
                    (await request(f.id, 'stay-change', { ...body, status: 'CHECKED_OUT' })).status,
                    422,
                );
                assert.equal((await request(f.id, 'stay-change', body)).status, 200);
            },
        );
        await context.test(
            'overlapping own nights are reusable and accepted history and original confirmation stay immutable',
            async () => {
                const f = await fixture();
                const room = await db.physicalRoom.create({
                    data: {
                        number: randomUUID().slice(0, 12).toUpperCase(),
                        floor: 1,
                        roomTypeId: f.type.id,
                    },
                });
                await createBookingOperationsService(db).apply(
                    f.id,
                    {
                        operationId: randomUUID(),
                        expectedVersion: 1,
                        action: 'ASSIGN_ROOM',
                        physicalRoomId: room.id,
                        reason: 'Test assignment.',
                    },
                    admin.id,
                );
                const event = await db.outboxEvent.findFirstOrThrow({
                    where: { bookingId: f.id, eventType: 'BOOKING_CONFIRMED' },
                });
                const beforeMessage = await loadNotificationMessage(db, event);
                const body = await f.reviewed();
                const [receipt, replay] = await Promise.all([
                    service.apply(f.id, body, admin.id),
                    other.apply(f.id, body, admin.id),
                ]);
                assert.deepEqual(receipt, replay);
                assert.equal(receipt.version, 3);
                const booking = await db.booking.findUniqueOrThrow({ where: { id: f.id } });
                assert.equal(booking.totalVnd, 3000000n);
                assert.equal(booking.checkIn.toISOString().slice(0, 10), f.dates.checkIn);
                assert.equal(booking.assignedRoomId, null);
                assert.equal(
                    (await createBookingService(db, bookingPolicy).createBooking(f.original, f.key))
                        .totalVnd,
                    '2000000',
                );
                assert.equal(
                    await db.bookingRoomNight.count({
                        where: { bookingId: f.id, releasedAt: null },
                    }),
                    0,
                );
                assert.equal(
                    await db.bookingNight.count({ where: { bookingId: f.id, releasedAt: null } }),
                    3,
                );
                const agreements = await db.bookingAgreement.findMany({
                    where: { bookingId: f.id },
                    orderBy: { version: 'asc' },
                });
                assert.equal(agreements.length, 2);
                assert.equal(
                    JSON.parse(JSON.stringify(agreements[0].snapshot)).totalVnd,
                    '2000000',
                );
                assert.equal((await loadNotificationMessage(db, event)).text, beforeMessage.text);
                await assert.rejects(
                    db.bookingAgreement.update({
                        where: { id: agreements[0].id },
                        data: { snapshot: {} },
                    }),
                );
                const detail = await createStaffBookingsService(db).detail(f.id);
                assert.equal(detail.nights.length, 3);
                assert.equal(detail.agreements.length, 2);
                assert.equal(detail.events[0].eventType, 'STAY_CHANGED');
                const access = createBookingAccessService(db);
                const verification = await access.issueVerification(f.id);
                const management = await access.exchangeVerification(verification.token);
                const guest = await createGuestBookingsService(db).detail(f.id, management.token);
                assert.equal(guest.totalVnd, '3000000');
                assert.equal(guest.nightlyRates.length, 3);
                assert.equal('agreements' in guest, false);
                await createBookingCancellationService(db).cancel(f.id, 'Changed plan cancelled.', {
                    kind: 'STAFF',
                    staffId: admin.id,
                });
                assert.equal(
                    await db.bookingNight.count({ where: { bookingId: f.id, releasedAt: null } }),
                    0,
                );
                const cancellation = await db.outboxEvent.findFirstOrThrow({
                    where: { bookingId: f.id, eventType: 'BOOKING_CANCELLED' },
                });
                assert.match((await loadNotificationMessage(db, cancellation)).text, /3000000 VND/);
                assert.deepEqual(await service.apply(f.id, body, admin.id), receipt);
            },
        );
        await context.test(
            'price changes and unavailable nights reject an old quote without releasing the original booking',
            async () => {
                const f = await fixture();
                const body = await f.reviewed();
                const day = {
                    roomTypeId_stayDate: {
                        roomTypeId: f.type.id,
                        stayDate: toCalendarDate(f.dates.checkIn),
                    },
                };
                await db.roomDailyRate.update({ where: day, data: { pricePerNight: 1200000 } });
                await assert.rejects(service.apply(f.id, body, admin.id), {
                    code: 'QUOTE_CHANGED',
                });
                assert.equal(
                    (await db.booking.findUniqueOrThrow({ where: { id: f.id } })).version,
                    1,
                );
                assert.equal(
                    await db.bookingNight.count({ where: { bookingId: f.id, releasedAt: null } }),
                    2,
                );
                const fresh = await f.reviewed();
                await db.roomInventoryDay.update({ where: day, data: { stopSell: true } });
                await assert.rejects(service.apply(f.id, fresh, admin.id), {
                    code: 'ROOM_UNAVAILABLE',
                });
                assert.equal(await db.bookingAgreement.count({ where: { bookingId: f.id } }), 1);
            },
        );
        await context.test(
            'a new booking and date amendment cannot both claim the final added night',
            async () => {
                const f = await fixture();
                const body = await f.reviewed();
                const competitor = {
                    ...f.original,
                    checkIn: addCalendarDays(f.start, 3),
                    checkOut: addCalendarDays(f.start, 4),
                    reviewedTotalVnd: '1000000',
                };
                const outcomes = await Promise.allSettled([
                    service.apply(f.id, body, admin.id),
                    createBookingService(otherDb, bookingPolicy).createBooking(
                        competitor,
                        randomUUID(),
                    ),
                ]);
                assert.equal(outcomes.filter((row) => row.status === 'fulfilled').length, 1);
                assert.equal(
                    await db.bookingNight.count({
                        where: {
                            roomTypeId: f.type.id,
                            stayDate: toCalendarDate(competitor.checkIn),
                            releasedAt: null,
                        },
                    }),
                    1,
                );
            },
        );
        await context.test(
            'a cancelled or expired booking cannot change dates and operation keys cannot change payload',
            async () => {
                const f = await fixture();
                const body = await f.reviewed();
                await service.apply(f.id, body, admin.id);
                await assert.rejects(
                    service.apply(f.id, { ...body, reason: 'Different reason' }, admin.id),
                    { code: 'IDEMPOTENCY_CONFLICT' },
                );
                const expired = await fixture();
                await db.booking.update({
                    where: { id: expired.id },
                    data: {
                        cancellationDeadlineAt: toCalendarDate(addCalendarDays(clock.today, -1)),
                    },
                });
                await assert.rejects(service.quote(expired.id, expired.dates), {
                    code: 'CHANGE_DEADLINE_PASSED',
                });
                const cancelled = await fixture();
                const pending = await cancelled.reviewed();
                await createBookingCancellationService(db).cancel(
                    cancelled.id,
                    'Test cancellation.',
                    { kind: 'STAFF', staffId: admin.id },
                );
                await assert.rejects(service.apply(cancelled.id, pending, admin.id), {
                    code: 'BOOKING_CHANGED',
                });
            },
        );
        await context.test(
            'event failures roll back repricing, agreements and every nightly allocation',
            async () => {
                const f = await fixture();
                const body = await f.reviewed();
                const before = await db.bookingNight.findMany({
                    where: { bookingId: f.id },
                    orderBy: { stayDate: 'asc' },
                });
                await db.$executeRawUnsafe(
                    `CREATE FUNCTION reject_stay_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type = 'STAY_CHANGED' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$`,
                );
                await db.$executeRawUnsafe(
                    'CREATE TRIGGER reject_stay_change BEFORE INSERT ON booking_events FOR EACH ROW EXECUTE FUNCTION reject_stay_change()',
                );
                try {
                    await assert.rejects(service.apply(f.id, body, admin.id));
                } finally {
                    await db.$executeRawUnsafe('DROP TRIGGER reject_stay_change ON booking_events');
                    await db.$executeRawUnsafe('DROP FUNCTION reject_stay_change()');
                }
                assert.deepEqual(
                    await db.bookingNight.findMany({
                        where: { bookingId: f.id },
                        orderBy: { stayDate: 'asc' },
                    }),
                    before,
                );
                assert.equal(await db.bookingAgreement.count({ where: { bookingId: f.id } }), 1);
                assert.equal(
                    (await db.booking.findUniqueOrThrow({ where: { id: f.id } })).version,
                    1,
                );
            },
        );
        await context.test(
            'flexible-change deadline is rechecked after waiting on inventory locks',
            async () => {
                const f = await fixture();
                const body = await f.reviewed();
                const locker = new pg.Client({ connectionString: url });
                await locker.connect();
                try {
                    await locker.query('BEGIN');
                    await locker.query(
                        'SELECT room_type_id FROM room_inventory_days WHERE room_type_id = $1 FOR UPDATE',
                        [f.type.id],
                    );
                    await db.$executeRaw`UPDATE bookings SET cancellation_deadline_at = clock_timestamp() + INTERVAL '400 milliseconds' WHERE id = ${f.id}::uuid`;
                    const pending = other.apply(f.id, body, admin.id);
                    const outcome = pending.then(
                        (value) => ({ value, error: null }),
                        (error) => ({ value: null, error }),
                    );
                    await locker.query('SELECT pg_sleep(0.65)');
                    await locker.query('COMMIT');
                    const result = await outcome;
                    assert.equal(result.error?.code, 'CHANGE_DEADLINE_PASSED');
                    assert.equal(
                        (await db.booking.findUniqueOrThrow({ where: { id: f.id } })).version,
                        1,
                    );
                } finally {
                    await locker.query('ROLLBACK');
                    await locker.end();
                }
            },
        );
        await context.test(
            'recorded cancellation remains valid when the wall clock falls behind creation',
            async () => {
                const f = await fixture();
                await db.$executeRaw`UPDATE bookings SET created_at = clock_timestamp() + INTERVAL '1 minute' WHERE id = ${f.id}::uuid`;
                const before = await db.booking.findUniqueOrThrow({ where: { id: f.id } });
                const receipt = await createBookingCancellationService(db).cancel(
                    f.id,
                    'Clock correction regression.',
                    { kind: 'STAFF', staffId: admin.id },
                );
                assert.ok(receipt.cancelledAt && receipt.cancelledAt >= before.createdAt);
                assert.equal(
                    await db.bookingNight.count({ where: { bookingId: f.id, releasedAt: null } }),
                    0,
                );
            },
        );
        await context.test(
            'disabled staff cannot apply a previously reviewed date change',
            async () => {
                const f = await fixture();
                const body = await f.reviewed();
                await db.staffUser.update({ where: { id: admin.id }, data: { isActive: false } });
                await assert.rejects(other.apply(f.id, body, admin.id), {
                    code: 'INVALID_CREDENTIALS',
                });
                assert.equal((await request(f.id, 'stay-change', body)).status, 401);
            },
        );
    } finally {
        await otherDb.$disconnect();
    }
}
