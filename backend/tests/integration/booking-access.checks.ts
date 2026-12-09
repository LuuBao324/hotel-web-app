import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createBookingAccessService } from '../../src/modules/bookings/booking-access.service.js';
import { HttpError } from '../../src/shared/errors/http-error.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import { runBookingVerificationChecks } from './booking-verification.checks.js';
import { runGuestBookingsChecks } from './guest-bookings.checks.js';
import {
    addCalendarDays,
    getPropertyDate,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

const denied = (error: unknown) =>
    error instanceof HttpError && error.status === 401 && error.code === 'BOOKING_ACCESS_DENIED';
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export async function runBookingAccessChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    baseUrl: string,
) {
    const other = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 2 }) });
    const first = createBookingAccessService(database);
    const second = createBookingAccessService(other);
    const room = await database.roomType.create({
        data: {
            slug: `access-${randomUUID()}`,
            name: 'Fictional Access Room',
            description: 'Guest access test fixture.',
            pricePerNight: 500000,
            maxGuests: 2,
            isPublished: true,
        },
    });
    const date = addCalendarDays(getPropertyDate(), 30);
    await database.roomInventoryDay.create({
        data: { roomTypeId: room.id, stayDate: toCalendarDate(date), allotment: 2 },
    });
    await database.roomDailyRate.create({
        data: { roomTypeId: room.id, stayDate: toCalendarDate(date), pricePerNight: 500000 },
    });
    const bookingService = createBookingService(database, bookingPolicy);
    async function fixtureBooking() {
        const receipt = await bookingService.createBooking(
            {
                roomTypeId: room.id,
                checkIn: date,
                checkOut: addCalendarDays(date, 1),
                guests: 1,
                guest: {
                    name: 'Fictional Access Guest',
                    email: 'access@example.test',
                    phone: '+84000000000',
                },
                reviewedTotalVnd: '500000',
                reviewedPolicyVersion: bookingPolicy.version,
            },
            randomUUID(),
        );
        return { id: receipt.bookingId };
    }
    const booking = await fixtureBooking();
    const otherBooking = await fixtureBooking();

    async function reset() {
        await database.bookingVerificationDelivery.deleteMany({
            where: { grant: { bookingId: booking.id } },
        });
        await database.bookingAccessGrant.deleteMany({ where: { bookingId: booking.id } });
    }

    try {
        await context.test(
            'hashes credentials, scopes management to one booking and separates token purposes',
            async () => {
                await reset();
                const issued = await first.issueVerification(booking.id);
                assert.match(issued.token, /^bv1_[A-Za-z0-9_-]{43}$/);
                const stored = await database.bookingAccessGrant.findUniqueOrThrow({
                    where: { tokenHash: digest(issued.token) },
                });
                assert.equal(
                    stored.expiresAt.getTime() - stored.createdAt.getTime(),
                    15 * 60 * 1000,
                );
                assert.ok(!JSON.stringify(stored).includes(issued.token));
                await assert.rejects(first.authorizeManagement(issued.token, booking.id), denied);
                const session = await first.exchangeVerification(issued.token);
                assert.equal(
                    await second.authorizeManagement(session.token, booking.id),
                    booking.id,
                );
                await assert.rejects(
                    first.authorizeManagement(session.token, otherBooking.id),
                    denied,
                );
                await assert.rejects(first.exchangeVerification(session.token), denied);
                await assert.rejects(first.exchangeVerification(issued.token), denied);
                for (const token of [
                    null,
                    {},
                    'H-REFERENCE-ONLY',
                    session.token + 'x',
                    'bm1_' + 'a'.repeat(43),
                ]) {
                    await assert.rejects(first.authorizeManagement(token, booking.id), denied);
                }
                // The guest credential must never satisfy staff JWT authentication.
                const response = await fetch(`${baseUrl}/api/v1/staff/auth/me`, {
                    headers: { Authorization: `Bearer ${session.token}` },
                });
                assert.equal(response.status, 401);
            },
        );

        await context.test(
            'simultaneous verification exchanges create exactly one management grant',
            async () => {
                await reset();
                const issued = await first.issueVerification(booking.id);
                const results = await Promise.allSettled([
                    first.exchangeVerification(issued.token),
                    second.exchangeVerification(issued.token),
                ]);
                assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
                for (const result of results)
                    if (result.status === 'rejected') assert.ok(denied(result.reason));
                assert.equal(
                    await database.bookingAccessGrant.count({
                        where: { bookingId: booking.id, kind: 'MANAGEMENT' },
                    }),
                    1,
                );
            },
        );

        await context.test(
            'resends serialize, replace pending links and preserve an existing verified session',
            async () => {
                await reset();
                const initial = await first.issueVerification(booking.id);
                const session = await first.exchangeVerification(initial.token);
                const links = await Promise.all([
                    first.issueVerification(booking.id),
                    second.issueVerification(booking.id),
                ]);
                assert.equal(
                    await first.authorizeManagement(session.token, booking.id),
                    booking.id,
                );
                const results = await Promise.allSettled(
                    links.map((link) => first.exchangeVerification(link.token)),
                );
                const successes = results.filter((result) => result.status === 'fulfilled');
                assert.equal(successes.length, 1);
                for (const result of results)
                    if (result.status === 'rejected') assert.ok(denied(result.reason));
                await assert.rejects(first.authorizeManagement(session.token, booking.id), denied);
            },
        );

        await context.test(
            'rejects expired verification/management and supports idempotent management revocation',
            async () => {
                await reset();
                const expired = await first.issueVerification(booking.id);
                await database.$executeRaw`UPDATE booking_access_grants SET created_at = CURRENT_TIMESTAMP - INTERVAL '20 minutes', expires_at = CURRENT_TIMESTAMP - INTERVAL '5 minutes' WHERE token_hash = ${digest(expired.token)}`;
                await assert.rejects(first.exchangeVerification(expired.token), denied);
                const valid = await first.issueVerification(booking.id);
                const session = await first.exchangeVerification(valid.token);
                await database.$executeRaw`UPDATE booking_access_grants SET created_at = CURRENT_TIMESTAMP - INTERVAL '20 minutes', expires_at = CURRENT_TIMESTAMP - INTERVAL '5 minutes' WHERE token_hash = ${digest(session.token)}`;
                await assert.rejects(first.authorizeManagement(session.token, booking.id), denied);
                const next = await first.issueVerification(booking.id);
                const active = await first.exchangeVerification(next.token);
                await first.revokeManagement(active.token);
                await second.revokeManagement(active.token);
                await assert.rejects(first.authorizeManagement(active.token, booking.id), denied);
            },
        );

        await context.test(
            'uses database time even if the application clock is ahead',
            async (test) => {
                await reset();
                test.mock.timers.enable({ apis: ['Date'], now: Date.now() + 24 * 60 * 60 * 1000 });
                try {
                    const issued = await first.issueVerification(booking.id);
                    const rows = await database.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    assert.ok(issued.expiresAt.getTime() > rows[0].now.getTime());
                    assert.ok(issued.expiresAt.getTime() < rows[0].now.getTime() + 16 * 60 * 1000);
                    const session = await first.exchangeVerification(issued.token);
                    assert.equal(
                        await first.authorizeManagement(session.token, booking.id),
                        booking.id,
                    );
                } finally {
                    test.mock.timers.reset();
                }
            },
        );

        await context.test(
            'failed management insertion rolls back consumption and permits a safe retry',
            async () => {
                await reset();
                const issued = await first.issueVerification(booking.id);
                await database.$executeRawUnsafe(
                    `CREATE FUNCTION fail_guest_management_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind = 'MANAGEMENT' THEN RAISE EXCEPTION 'Test-only insertion failure'; END IF; RETURN NEW; END $$`,
                );
                await database.$executeRawUnsafe(
                    `CREATE TRIGGER fail_guest_management_insert BEFORE INSERT ON booking_access_grants FOR EACH ROW EXECUTE FUNCTION fail_guest_management_insert()`,
                );
                try {
                    await assert.rejects(first.exchangeVerification(issued.token));
                    const grant = await database.bookingAccessGrant.findUniqueOrThrow({
                        where: { tokenHash: digest(issued.token) },
                    });
                    assert.equal(grant.consumedAt, null);
                } finally {
                    await database.$executeRawUnsafe(
                        'DROP TRIGGER fail_guest_management_insert ON booking_access_grants',
                    );
                    await database.$executeRawUnsafe(
                        'DROP FUNCTION fail_guest_management_insert()',
                    );
                }
                const session = await second.exchangeVerification(issued.token);
                assert.equal(
                    await first.authorizeManagement(session.token, booking.id),
                    booking.id,
                );
                await assert.rejects(first.issueVerification(randomUUID()), denied);
            },
        );
        await runGuestBookingsChecks(context, database, url, booking.id, otherBooking.id, baseUrl);
        await runBookingVerificationChecks(context, database, url, booking.id, baseUrl);
    } finally {
        await reset();
        await other.$disconnect();
    }
}
