import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createStaffCalendarService } from '../../src/modules/room-types/staff-calendar.service.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import {
    addCalendarDays,
    getPropertyDate,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

type Request = (
    method: string,
    path?: string,
    body?: unknown,
    token?: string | null,
    origin?: string,
) => Promise<Response>;
export async function runStaffCalendarChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    request: Request,
    adminId: string,
    receptionistToken: string,
) {
    const service = createStaffCalendarService(database);
    const other = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 2 }) });
    const start = addCalendarDays(getPropertyDate(), 70);
    const end = addCalendarDays(start, 2);
    const values = {
        start,
        end,
        allotment: 1,
        blocked: 0,
        stopSell: false,
        pricePerNight: 500000,
        expectedVersion: 1,
    };
    async function fixture() {
        return database.roomType.create({
            data: {
                slug: `calendar-${randomUUID()}`,
                name: 'Calendar Test Room',
                description: 'Fictional test room.',
                pricePerNight: 500000,
                maxGuests: 2,
                isPublished: true,
            },
        });
    }
    function booking(roomTypeId: number) {
        return {
            roomTypeId,
            checkIn: start,
            checkOut: end,
            guests: 2,
            guest: {
                name: 'Fictional Calendar Guest',
                email: 'calendar@example.test',
                phone: '+84000000000',
            },
            reviewedTotalVnd: '1000000',
            reviewedPolicyVersion: bookingPolicy.version,
        };
    }
    try {
        await context.test(
            'calendar endpoints require ADMIN, validate bounded ranges and reject untrusted fields',
            async () => {
                const room = await fixture();
                const path = `/${room.id}/calendar`;
                for (const [method, suffix, body] of [
                    ['GET', `?start=${start}&end=${end}`, undefined],
                    ['PUT', '', values],
                ] as const) {
                    assert.equal((await request(method, path + suffix, body, null)).status, 401);
                    assert.equal(
                        (await request(method, path + suffix, body, receptionistToken)).status,
                        403,
                    );
                }
                for (const body of [
                    { ...values, pricePerNight: 0.1 },
                    { ...values, allotment: -1 },
                    { ...values, blocked: 2 },
                    { ...values, stopSell: 'false' },
                    { ...values, booked: 0 },
                    { ...values, end: start },
                    { ...values, end: addCalendarDays(start, 32) },
                    { ...values, start: '2027-02-30' },
                ]) {
                    assert.equal((await request('PUT', path, body)).status, 422);
                }
                assert.equal(
                    (await request('GET', `${path}?start=${start}&end=${end}&start=${start}`))
                        .status,
                    422,
                );
                assert.equal(
                    (await request('PUT', path, values, undefined, 'https://attacker.example'))
                        .status,
                    403,
                );
                assert.equal(
                    (await request('GET', `/2147483647/calendar?start=${start}&end=${end}`)).status,
                    404,
                );
                const missing = await request('GET', `${path}?start=${start}&end=${end}`);
                assert.equal(missing.status, 200);
                assert.equal(missing.headers.get('cache-control'), 'no-store');
                const result = (await missing.json()).data;
                assert.equal(result.days.length, 2);
                assert.equal(result.days[0].pricePerNight, null);
                assert.equal(result.days[0].allotment, null);
                assert.equal(result.days[0].available, 0);
            },
        );
        await context.test(
            'calendar saves create missing nights, preserve accepted prices and roll back a whole range on capacity failure',
            async () => {
                const room = await fixture();
                const path = `/${room.id}/calendar`;
                const response = await request('PUT', path, values);
                assert.equal(response.status, 200);
                assert.equal((await response.json()).data.room.version, 2);
                const accepted = await createBookingService(database, bookingPolicy).createBooking(
                    booking(room.id),
                    randomUUID(),
                );
                const before = await service.read(room.id, { start, end });
                assert.ok(before.days.every((day) => day.booked === 1 && day.available === 0));
                const widerStart = addCalendarDays(start, -1);
                const failed = await request('PUT', path, {
                    ...values,
                    start: widerStart,
                    allotment: 0,
                    pricePerNight: 999999,
                    expectedVersion: 2,
                });
                assert.equal(failed.status, 409);
                assert.equal((await failed.json()).code, 'INVENTORY_IN_USE');
                assert.equal(
                    await database.roomInventoryDay.count({
                        where: { roomTypeId: room.id, stayDate: toCalendarDate(widerStart) },
                    }),
                    0,
                );
                assert.deepEqual(await service.read(room.id, { start, end }), before);
                const saved = await service.update(
                    room.id,
                    {
                        ...values,
                        allotment: 3,
                        blocked: 1,
                        stopSell: true,
                        pricePerNight: 700000,
                        expectedVersion: 2,
                    },
                    adminId,
                );
                assert.ok(
                    saved.days.every(
                        (day) =>
                            day.booked === 1 && day.available === 0 && day.pricePerNight === 700000,
                    ),
                );
                const agreement = await database.booking.findUniqueOrThrow({
                    where: { id: accepted.bookingId },
                    include: { nights: true },
                });
                assert.equal(agreement.totalVnd, 1000000n);
                assert.ok(agreement.nights.every((night) => night.priceVnd === 500000));
                await assert.rejects(
                    createBookingService(other, bookingPolicy).createBooking(
                        booking(room.id),
                        randomUUID(),
                    ),
                    { code: 'ROOM_UNAVAILABLE' },
                );
                await assert.rejects(
                    service.update(room.id, { ...values, expectedVersion: 2 }, adminId),
                    { code: 'ROOM_TYPE_CHANGED' },
                );
                const yesterday = addCalendarDays(getPropertyDate(), -1);
                await assert.rejects(
                    service.update(
                        room.id,
                        { ...values, start: yesterday, end: getPropertyDate(), expectedVersion: 3 },
                        adminId,
                    ),
                    { code: 'PAST_DATE' },
                );
            },
        );
        for (const adminFirst of [true, false]) {
            await context.test(
                `booking and inventory edits serialize when ${adminFirst ? 'admin' : 'booking'} locks first`,
                async () => {
                    const room = await fixture();
                    await service.update(room.id, values, adminId);
                    const locker = new pg.Client({ connectionString: url });
                    await locker.connect();
                    const pending: Promise<unknown>[] = [];
                    async function wait(count: number) {
                        const deadline = Date.now() + 2000;
                        while (Date.now() < deadline) {
                            await locker.query('SELECT pg_stat_clear_snapshot()');
                            const result = await locker.query<{ count: string }>(
                                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%SELECT id FROM room_types WHERE id%'",
                            );
                            if (Number(result.rows[0].count) === count) return;
                            await new Promise((resolve) => setTimeout(resolve, 10));
                        }
                        assert.fail('Both operations must contend on the parent lock.');
                    }
                    try {
                        await locker.query('BEGIN');
                        await locker.query('SELECT id FROM room_types WHERE id = $1 FOR UPDATE', [
                            room.id,
                        ]);
                        const edit = () =>
                            createStaffCalendarService(other).update(
                                room.id,
                                { ...values, allotment: 0, expectedVersion: 2 },
                                adminId,
                            );
                        const reserve = () =>
                            createBookingService(database, bookingPolicy).createBooking(
                                booking(room.id),
                                randomUUID(),
                            );
                        pending.push(adminFirst ? edit() : reserve());
                        // Attach rejection handlers before releasing locks.
                        const first = Promise.allSettled(pending);
                        await wait(1);
                        pending.push(adminFirst ? reserve() : edit());
                        const all = Promise.allSettled(pending);
                        await wait(2);
                        await locker.query('COMMIT');
                        await first;
                        const results = await all;
                        assert.equal(results[0].status, 'fulfilled');
                        assert.equal(results[1].status, 'rejected');
                        if (results[1].status === 'rejected')
                            assert.equal(
                                results[1].reason.code,
                                adminFirst ? 'ROOM_UNAVAILABLE' : 'INVENTORY_IN_USE',
                            );
                        const calendar = await service.read(room.id, { start, end });
                        assert.ok(
                            calendar.days.every(
                                (day) =>
                                    day.allotment === (adminFirst ? 0 : 1) &&
                                    day.booked === (adminFirst ? 0 : 1),
                            ),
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
            'calendar writes recheck current staff permissions inside the transaction',
            async () => {
                const room = await fixture();
                const staff = await database.staffUser.create({
                    data: {
                        normalizedEmail: `calendar-disabled-${randomUUID()}@example.test`,
                        passwordHash: (
                            await database.staffUser.findUniqueOrThrow({ where: { id: adminId } })
                        ).passwordHash,
                        role: 'RECEPTIONIST',
                    },
                });
                await assert.rejects(service.update(room.id, values, staff.id), { status: 403 });
                await database.staffUser.update({
                    where: { id: staff.id },
                    data: { role: 'ADMIN', isActive: false },
                });
                await assert.rejects(service.update(room.id, values, staff.id), { status: 401 });
            },
        );
    } finally {
        await other.$disconnect();
    }
}
