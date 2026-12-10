import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { hash } from 'argon2';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { createStaffCancellationService } from '../../src/modules/bookings/staff-cancellation.service.js';
import { createStaffBookingsService } from '../../src/modules/bookings/staff-bookings.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import {
    addCalendarDays,
    getPropertyDate,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

export async function runStaffOverviewChecks(
    context: TestContext,
    database: PrismaClient,
    baseUrl: string,
) {
    const password = 'Fictional-overview-staff-2027';
    const passwordHash = await hash(password);
    const admin = await database.staffUser.create({
        data: {
            normalizedEmail: `overview-admin-${randomUUID()}@example.test`,
            passwordHash,
            role: 'ADMIN',
        },
    });
    const reader = await database.staffUser.create({
        data: {
            normalizedEmail: `overview-reader-${randomUUID()}@example.test`,
            passwordHash,
            role: 'RECEPTIONIST',
        },
    });
    const secret = process.env.STAFF_JWT_SECRET;
    assert.ok(secret);
    const identity = createIdentityService(database, secret);
    const tokens = await Promise.all(
        [admin, reader].map((staff) =>
            identity
                .login({ email: staff.normalizedEmail, password }, 'overview-tests')
                .then((value) => value.accessToken),
        ),
    );
    const date = addCalendarDays(getPropertyDate(), 1900);
    const previous = addCalendarDays(date, -1);
    const next = addCalendarDays(date, 1);
    const room = await database.roomType.create({
        data: {
            slug: `overview-${randomUUID()}`,
            name: 'Accepted Overview Room',
            description: 'Fictional overview fixture.',
            pricePerNight: 500000,
            maxGuests: 2,
            isPublished: true,
        },
    });
    for (const day of [previous, date]) {
        await database.roomInventoryDay.create({
            data: { roomTypeId: room.id, stayDate: toCalendarDate(day), allotment: 12, blocked: 2 },
        });
        await database.roomDailyRate.create({
            data: { roomTypeId: room.id, stayDate: toCalendarDate(day), pricePerNight: 500000 },
        });
    }
    const bookingService = createBookingService(database, bookingPolicy);
    const create = async (checkIn: string, checkOut: string, index: number) =>
        bookingService.createBooking(
            {
                roomTypeId: room.id,
                checkIn,
                checkOut,
                guests: 2,
                guest: {
                    name: `Fictional Arrival ${index}`,
                    email: `arrival-${index}@example.test`,
                    phone: '+84000000000',
                },
                reviewedTotalVnd: checkIn === previous && checkOut === next ? '1000000' : '500000',
                reviewedPolicyVersion: bookingPolicy.version,
            },
            randomUUID(),
        );
    const arrivals = [];
    for (let index = 0; index < 8; index++) arrivals.push(await create(date, next, index));
    await create(previous, next, 8);
    await create(previous, date, 9);
    const cancelled = arrivals[0];
    assert.ok(cancelled);
    await createStaffCancellationService(database).cancel(
        cancelled.bookingId,
        'Overview fixture',
        admin.id,
    );
    for (const mode of ['stopped', 'missing-rate', 'unpublished']) {
        const other = await database.roomType.create({
            data: {
                slug: `overview-${mode}-${randomUUID()}`,
                name: mode,
                description: 'Own fixture.',
                maxGuests: 2,
                pricePerNight: 500000,
                isPublished: mode !== 'unpublished',
            },
        });
        await database.roomInventoryDay.create({
            data: {
                roomTypeId: other.id,
                stayDate: toCalendarDate(date),
                allotment: 100,
                stopSell: mode === 'stopped',
            },
        });
        if (mode !== 'missing-rate')
            await database.roomDailyRate.create({
                data: {
                    roomTypeId: other.id,
                    stayDate: toCalendarDate(date),
                    pricePerNight: 500000,
                },
            });
    }
    const get = (token?: string, query = `date=${date}`) =>
        fetch(`${baseUrl}/api/v1/staff/bookings/overview?${query}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
    await context.test(
        'overview requires staff bearer authentication and never accepts reference-only or cookie access',
        async () => {
            for (const token of [undefined, 'invalid.token.signature']) {
                const response = await get(token);
                assert.equal(response.status, 401);
                assert.equal(response.headers.get('cache-control'), 'no-store');
                assert.ok(!JSON.stringify(await response.json()).includes('Fictional Arrival'));
            }
            assert.equal(
                (
                    await fetch(`${baseUrl}/api/v1/staff/bookings/overview`, {
                        headers: { Cookie: 'staff_refresh=fictional' },
                    })
                ).status,
                401,
            );
        },
    );
    await context.test(
        'both roles see consistent bounded arrivals and dated sellable inventory without contact details',
        async () => {
            await database.roomType.update({
                where: { id: room.id },
                data: { name: 'Edited catalogue name' },
            });
            for (const token of tokens) {
                const response = await get(token);
                assert.equal(response.status, 200);
                assert.equal(response.headers.get('cache-control'), 'no-store');
                const body = await response.json();
                assert.deepEqual(body.data.counts, {
                    arrivals: 7,
                    departures: 1,
                    reservedRooms: 8,
                    availableRooms: 2,
                });
                assert.equal(body.data.arrivals.length, 6);
                assert.equal(body.data.hasMoreArrivals, true);
                assert.equal(body.data.date, date);
                assert.equal(body.data.timeZone, 'Asia/Ho_Chi_Minh');
                assert.ok(
                    body.data.arrivals.every(
                        (row: { roomNameSnapshot: string; status: string }) =>
                            row.roomNameSnapshot === 'Accepted Overview Room' &&
                            row.status === 'CONFIRMED',
                    ),
                );
                for (const value of [
                    'guestEmail',
                    'guestPhone',
                    'passwordHash',
                    'tokenHash',
                    'providerMessageId',
                ])
                    assert.ok(!JSON.stringify(body).includes(value));
            }
        },
    );
    await context.test(
        'departure is excluded from reserved nights and invalid date queries are rejected',
        async () => {
            const response = await get(tokens[0], `date=${next}`);
            const body = await response.json();
            assert.deepEqual(body.data.counts, {
                arrivals: 0,
                departures: 8,
                reservedRooms: 0,
                availableRooms: 0,
            });
            assert.deepEqual(body.data.arrivals, []);
            assert.equal(body.data.hasMoreArrivals, false);
            for (const query of [
                'date=2027-02-30',
                'date=invalid',
                `date=${date}&date=${next}`,
                `date=${date}&include=guest`,
            ])
                assert.equal((await get(tokens[0], query)).status, 422);
        },
    );
    await context.test(
        'the default hotel day follows database time despite application clock skew',
        async (test) => {
            const [clock] = await database.$queryRaw<
                { date: string }[]
            >`SELECT (clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS date`;
            assert.ok(clock);
            test.mock.timers.enable({ apis: ['Date'], now: Date.now() + 86400000 * 500 });
            try {
                assert.equal(
                    (await createStaffBookingsService(database).overview()).date,
                    clock.date,
                );
            } finally {
                test.mock.timers.reset();
            }
        },
    );
    await context.test(
        'disabled staff cannot reuse an existing dashboard access token',
        async () => {
            await database.staffUser.update({
                where: { id: reader.id },
                data: { isActive: false },
            });
            assert.equal((await get(tokens[1])).status, 401);
        },
    );
}
