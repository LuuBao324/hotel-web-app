import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { runBookingSchemaChecks } from './booking-schema.checks.js';
import { runBookingTransactionChecks } from './booking-transaction.checks.js';
import { runIdentityChecks } from './identity.checks.js';
import { runStaffRoomTypesChecks } from './staff-room-types.checks.js';
import { runStaffBookingsChecks } from './staff-bookings.checks.js';
import { runStaffCancellationChecks } from './staff-cancellation.checks.js';
import { runNotificationChecks } from './notifications.checks.js';
import { runResendChecks } from './resend.checks.js';
import { runDeploymentChecks } from './deployment.checks.js';
import { runBookingAccessChecks } from './booking-access.checks.js';
import { runGuestCancellationChecks } from './guest-cancellation.checks.js';
import { runStaffOverviewChecks } from './staff-overview.checks.js';
import { runConversationChecks } from './conversations.checks.js';
import { runRealtimeChecks } from './conversations-realtime.checks.js';
import { runPhysicalRoomChecks } from './physical-rooms.checks.js';
import { runHotelServicesChecks } from './hotel-services.checks.js';
import { runBookingOperationsChecks } from './booking-operations.checks.js';
import { runBookingChangesChecks } from './booking-changes.checks.js';
import { runPaymentChecks } from './payments.checks.js';
import {
    addCalendarDays,
    getPropertyDate,
    getStayDates,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

const configuredUrl = process.env.DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.STAFF_JWT_SECRET = randomBytes(48).toString('base64url');
process.env.WEB_ORIGIN = 'http://127.0.0.1:5173';
process.env.NOTIFICATION_CHANNEL = 'LOCAL';
process.env.NOTIFICATION_WORKER_ENABLED = 'false';
process.env.BOOKING_RATE_LIMIT = '1000';
process.env.SERVE_FRONTEND = 'false';
process.env.TRUST_PROXY_HOPS = '0';
process.env.GUEST_VERIFICATION_ENABLED = 'false';
process.env.CHAT_ENABLED = 'false';
process.env.HOTEL_AI_ENABLED = 'false';
process.env.VNPAY_SANDBOX_ENABLED = 'false';
process.env.GUEST_VERIFICATION_WORKER_ENABLED = 'false';
process.env.GUEST_VERIFICATION_CHANNEL = 'LOCAL';
delete process.env.GUEST_VERIFICATION_SECRET;
delete process.env.AVAILABILITY_REDIS_URL;
assert.ok(configuredUrl, 'Configure DATABASE_URL before running integration tests.');

const testUrl = new URL(configuredUrl);
assert.ok(
    ['127.0.0.1', 'localhost', '[::1]'].includes(testUrl.hostname),
    'Integration tests may create temporary databases only on localhost.',
);

const testDatabase = `hotelwebapp_test_${randomUUID().replaceAll('-', '')}`;
testUrl.pathname = `/${testDatabase}`;

const adminUrl = new URL(configuredUrl);
adminUrl.pathname = '/postgres';
const admin = new pg.Pool({ connectionString: adminUrl.toString(), max: 1 });

let database: typeof import('../../src/config/database.js');
let server: Server | undefined;
let baseUrl = '';
let publishedId = 0;
let createdDatabase = false;

function runPrisma(args: string[]): void {
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', ...args], {
        env: { ...process.env, DATABASE_URL: testUrl.toString() },
        stdio: 'pipe',
    });
}

before(async () => {
    // The identifier contains only a fixed prefix and generated hexadecimal characters.
    await admin.query(`CREATE DATABASE "${testDatabase}"`);
    createdDatabase = true;
    process.env.DATABASE_URL = testUrl.toString();
    runPrisma(['migrate', 'deploy']);

    database = await import('../../src/config/database.js');
    const [connection] = await database.prisma.$queryRaw<
        { name: string }[]
    >`SELECT current_database() AS name`;
    assert.equal(
        connection?.name,
        testDatabase,
        'Refusing fixture writes outside the isolated test database.',
    );
    const published = await database.prisma.roomType.create({
        data: {
            slug: 'integration-published',
            name: 'Integration Room',
            description: 'A room created exclusively in the temporary test database.',
            pricePerNight: 2345678,
            maxGuests: 2,
            isPublished: true,
        },
    });
    publishedId = published.id;

    await database.prisma.roomType.create({
        data: {
            slug: 'integration-draft',
            name: 'Unpublished Room',
            description: 'This draft must not appear in the public catalogue.',
            pricePerNight: 1000000,
            maxGuests: 3,
        },
    });

    const { app } = await import('../../src/app.js');
    const listener = app.listen(0, '127.0.0.1');
    server = listener;
    await new Promise<void>((resolve, reject) => {
        listener.once('listening', resolve);
        listener.once('error', reject);
    });
    const address = listener.address();
    assert.ok(address && typeof address !== 'string');
    baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
    try {
        if (server) {
            const listener = server;
            await new Promise<void>((resolve, reject) => {
                listener.close((error) => (error ? reject(error) : resolve()));
            });
        }
        if (database) await database.prisma.$disconnect();
    } finally {
        try {
            if (createdDatabase) await admin.query(`DROP DATABASE "${testDatabase}"`);
        } finally {
            await admin.end();
        }
    }
});

test('booking policy comes from the server and validates calendar dates', async () => {
    const response = await fetch(`${baseUrl}/api/v1/bookings/policy?checkIn=2027-01-02`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
        data: {
            version: 'demo-flexible-v1',
            terms: 'Free cancellation before 18:00 (Asia/Ho_Chi_Minh) on the day before check-in',
            cancellationDeadlineAt: '2027-01-01T11:00:00.000Z',
        },
    });
    for (const query of ['', '?checkIn=2027-02-30', '?checkIn=2027-01-02&checkIn=2027-01-03']) {
        const invalid = await fetch(`${baseUrl}/api/v1/bookings/policy${query}`);
        assert.equal(invalid.status, 422);
        assert.equal((await invalid.json()).code, 'VALIDATION_ERROR');
    }
});

test('public catalogue reads persisted published rooms and excludes drafts', async () => {
    const response = await fetch(`${baseUrl}/api/v1/room-types`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        data: [
            {
                id: publishedId,
                name: 'Integration Room',
                description: 'A room created exclusively in the temporary test database.',
                pricePerNight: 2345678,
                maxGuests: 2,
            },
        ],
    });
});

test('room detail returns the published record with only public fields', async () => {
    const response = await fetch(`${baseUrl}/api/v1/room-types/${publishedId}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        data: {
            id: publishedId,
            name: 'Integration Room',
            description: 'A room created exclusively in the temporary test database.',
            pricePerNight: 2345678,
            maxGuests: 2,
        },
    });
});

test('missing and unpublished room details have the same public 404 response', async () => {
    const draft = await database.prisma.roomType.findUniqueOrThrow({
        where: { slug: 'integration-draft' },
    });

    for (const id of [draft.id, 2147483647]) {
        const response = await fetch(`${baseUrl}/api/v1/room-types/${id}`);
        assert.equal(response.status, 404);
        assert.deepEqual(await response.json(), {
            code: 'ROOM_NOT_FOUND',
            message: 'The requested room could not be found.',
            requestId: response.headers.get('X-Request-Id'),
        });
    }
});

test('invalid detail IDs produce validation errors before a database query', async () => {
    for (const id of ['0', '-1', 'abc', '1.5', '1e1', '01', '2147483648']) {
        const response = await fetch(`${baseUrl}/api/v1/room-types/${id}`);
        assert.equal(response.status, 422, id);
        const body: unknown = await response.json();
        assert.ok(typeof body === 'object' && body !== null && 'code' in body);
        assert.equal(body.code, 'VALIDATION_ERROR');
        assert.ok('fieldErrors' in body);
        assert.ok(
            typeof body.fieldErrors === 'object' &&
                body.fieldErrors !== null &&
                'id' in body.fieldErrors &&
                Array.isArray(body.fieldErrors.id),
        );
    }
});

test('guest filter uses capacity and orders by price then ID', async () => {
    const first = await database.prisma.roomType.create({
        data: {
            slug: 'integration-guests-three',
            name: 'Three Guest Room',
            description: 'A published capacity-filter fixture.',
            pricePerNight: 1000000,
            maxGuests: 3,
            isPublished: true,
        },
    });
    const second = await database.prisma.roomType.create({
        data: {
            slug: 'integration-guests-four',
            name: 'Four Guest Room',
            description: 'A published capacity-filter fixture.',
            pricePerNight: 1000000,
            maxGuests: 4,
            isPublished: true,
        },
    });
    const publicFields = (room: typeof first) => ({
        id: room.id,
        name: room.name,
        description: room.description,
        pricePerNight: room.pricePerNight,
        maxGuests: room.maxGuests,
    });

    try {
        const all = await fetch(`${baseUrl}/api/v1/room-types?guests=1`);
        assert.equal(all.status, 200);
        const allBody: unknown = await all.json();
        const original = await database.prisma.roomType.findUniqueOrThrow({
            where: { id: publishedId },
        });
        assert.deepEqual(allBody, {
            data: [publicFields(first), publicFields(second), publicFields(original)],
        });

        const three = await fetch(`${baseUrl}/api/v1/room-types?guests=3`);
        assert.equal(three.status, 200);
        assert.deepEqual(await three.json(), {
            data: [publicFields(first), publicFields(second)],
        });

        const four = await fetch(`${baseUrl}/api/v1/room-types?guests=4`);
        assert.equal(four.status, 200);
        assert.deepEqual(await four.json(), { data: [publicFields(second)] });

        const five = await fetch(`${baseUrl}/api/v1/room-types?guests=5`);
        assert.equal(five.status, 200);
        assert.deepEqual(await five.json(), { data: [] });
    } finally {
        await database.prisma.roomType.deleteMany({
            where: { id: { in: [first.id, second.id] } },
        });
    }
});

test('invalid guest counts return field validation errors', async () => {
    for (const query of [
        'guests=0',
        'guests=-1',
        'guests=1.5',
        'guests=abc',
        'guests=',
        'guests=21',
        'guests=Infinity',
        'guests=1e1',
        'guests=1&guests=2',
    ]) {
        const response = await fetch(`${baseUrl}/api/v1/room-types?${query}`);
        assert.equal(response.status, 422, query);
        const body: unknown = await response.json();
        assert.ok(typeof body === 'object' && body !== null && 'code' in body);
        assert.equal(body.code, 'VALIDATION_ERROR');
        assert.ok('fieldErrors' in body);
        assert.ok(
            typeof body.fieldErrors === 'object' &&
                body.fieldErrors !== null &&
                'guests' in body.fieldErrors &&
                Array.isArray(body.fieldErrors.guests),
        );
        assert.ok('requestId' in body);
        assert.equal(body.requestId, response.headers.get('X-Request-Id'));
    }
});

test('catalogue reflects changes made in PostgreSQL', async () => {
    await database.prisma.roomType.update({
        where: { id: publishedId },
        data: { name: 'Updated Integration Room', pricePerNight: 3456789 },
    });

    const response = await fetch(`${baseUrl}/api/v1/room-types`);
    assert.equal(response.status, 200);
    const payload = await response.text();
    assert.match(payload, /Updated Integration Room/);
    assert.match(payload, /3456789/);
});

test('database rejects negative prices and zero occupancy', async () => {
    const before = await database.prisma.roomType.findUniqueOrThrow({
        where: { id: publishedId },
    });
    await assert.rejects(
        database.prisma.roomType.update({
            where: { id: publishedId },
            data: { pricePerNight: -1 },
        }),
    );
    await assert.rejects(
        database.prisma.roomType.update({
            where: { id: publishedId },
            data: { maxGuests: 0 },
        }),
    );
    const room = await database.prisma.roomType.findUniqueOrThrow({
        where: { id: publishedId },
    });
    assert.equal(room.pricePerNight, before.pricePerNight);
    assert.equal(room.maxGuests, before.maxGuests);
});

test('unknown endpoints return a structured error and request ID', async () => {
    const response = await fetch(`${baseUrl}/api/v1/not-an-endpoint`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
        code: 'NOT_FOUND',
        message: 'The requested endpoint does not exist.',
        requestId: response.headers.get('X-Request-Id'),
    });
    assert.ok(response.headers.get('X-Request-Id'));
});

test('query failures return a safe error while liveness remains available', async () => {
    await database.prisma.$executeRaw`ALTER TABLE room_types RENAME TO room_types_unavailable`;

    try {
        const response = await fetch(`${baseUrl}/api/v1/room-types`);
        assert.equal(response.status, 500);
        assert.deepEqual(await response.json(), {
            code: 'INTERNAL_ERROR',
            message: 'An unexpected error occurred. Please try again later.',
            requestId: response.headers.get('X-Request-Id'),
        });

        const health = await fetch(`${baseUrl}/api/v1/health`);
        assert.equal(health.status, 200);
    } finally {
        await database.prisma.$executeRaw`ALTER TABLE room_types_unavailable RENAME TO room_types`;
    }
});

test('hotel calendar dates handle local midnight, leap days, and exclusive departure', () => {
    assert.equal(getPropertyDate(new Date('2026-11-30T16:59:59.000Z')), '2026-11-30');
    assert.equal(getPropertyDate(new Date('2026-11-30T17:00:00.000Z')), '2026-12-01');
    assert.deepEqual(getStayDates('2028-02-28', '2028-03-01'), ['2028-02-28', '2028-02-29']);
    assert.deepEqual(getStayDates('2026-12-31', '2027-01-02'), ['2026-12-31', '2027-01-01']);
});

test('availability validates dates and guest count before searching', async () => {
    const today = getPropertyDate();
    const tomorrow = addCalendarDays(today, 1);
    const cases: Record<string, string>[] = [
        { checkOut: tomorrow },
        { checkIn: today },
        { checkIn: today, checkOut: today },
        { checkIn: tomorrow, checkOut: today },
        { checkIn: today, checkOut: addCalendarDays(today, 31) },
        { checkIn: addCalendarDays(today, -1), checkOut: tomorrow },
        { checkIn: '2099-02-29', checkOut: '2099-03-02' },
        { checkIn: '2099/01/01', checkOut: '2099-01-03' },
        { checkIn: today + 'T00:00:00Z', checkOut: tomorrow },
        { checkIn: today, checkOut: tomorrow, guests: '0' },
        { checkIn: today, checkOut: tomorrow, guests: '21' },
        { checkIn: today, checkOut: tomorrow, guests: '1.5' },
    ];

    for (const query of cases) {
        const response = await fetch(
            `${baseUrl}/api/v1/availability?${new URLSearchParams(query)}`,
        );
        assert.equal(response.status, 422, JSON.stringify(query));
        const body: unknown = await response.json();
        assert.ok(typeof body === 'object' && body !== null && 'code' in body);
        assert.equal(body.code, 'VALIDATION_ERROR');
        assert.ok('fieldErrors' in body);
    }

    const repeated = await fetch(
        `${baseUrl}/api/v1/availability?checkIn=${today}&checkIn=${tomorrow}&checkOut=${tomorrow}`,
    );
    assert.equal(repeated.status, 422);
});

test('availability requires every night and sums dated rates without a catalogue fallback', async () => {
    const checkIn = addCalendarDays(getPropertyDate(), 10);
    const checkOut = addCalendarDays(checkIn, 3);
    const dates = getStayDates(checkIn, checkOut);
    const prices = [1000000, 1500000, 2000000];
    const allotments = [3, 2, 5];
    const blocked = [0, 1, 1];
    const createdIds: number[] = [];

    async function fixture(
        slug: string,
        options: {
            missingRate?: number;
            missingInventory?: number;
            stopSell?: number;
            fullyBlocked?: number;
            published?: boolean;
            maxGuests?: number;
            fixedPrice?: number;
        } = {},
    ) {
        const room = await database.prisma.roomType.create({
            data: {
                slug,
                name: slug,
                description: 'Availability integration fixture.',
                pricePerNight: 999999,
                maxGuests: options.maxGuests ?? 3,
                isPublished: options.published ?? true,
            },
        });
        createdIds.push(room.id);
        await database.prisma.roomInventoryDay.createMany({
            data: dates.flatMap((date, index) =>
                options.missingInventory === index
                    ? []
                    : [
                          {
                              roomTypeId: room.id,
                              stayDate: toCalendarDate(date),
                              allotment: allotments[index],
                              blocked:
                                  options.fullyBlocked === index
                                      ? allotments[index]
                                      : blocked[index],
                              stopSell: options.stopSell === index,
                          },
                      ],
            ),
        });
        await database.prisma.roomDailyRate.createMany({
            data: dates.flatMap((date, index) =>
                options.missingRate === index
                    ? []
                    : [
                          {
                              roomTypeId: room.id,
                              stayDate: toCalendarDate(date),
                              pricePerNight: options.fixedPrice ?? prices[index],
                          },
                      ],
            ),
        });
        return {
            id: room.id,
            name: room.name,
            description: room.description,
            maxGuests: room.maxGuests,
        };
    }

    try {
        const full = await fixture('availability-full');
        const cheaper = await fixture('availability-cheaper', { fixedPrice: 500000, maxGuests: 4 });
        await fixture('availability-missing-rate', { missingRate: 1 });
        await fixture('availability-missing-inventory', { missingInventory: 1 });
        await fixture('availability-closed-night', { stopSell: 1 });
        await fixture('availability-fully-blocked', { fullyBlocked: 1 });
        await fixture('availability-low-capacity', { maxGuests: 1 });
        await fixture('availability-unpublished', { published: false });
        // A closed departure date must not exclude the occupied nights before it.
        await database.prisma.roomInventoryDay.create({
            data: {
                roomTypeId: full.id,
                stayDate: toCalendarDate(checkOut),
                allotment: 0,
                stopSell: true,
            },
        });

        const response = await fetch(
            `${baseUrl}/api/v1/availability?checkIn=${checkIn}&checkOut=${checkOut}&guests=2`,
        );
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await response.json(), {
            data: [
                {
                    roomType: cheaper,
                    availableRooms: 1,
                    nightlyRates: dates.map((date) => ({ date, pricePerNight: 500000 })),
                    roomSubtotal: 1500000,
                },
                {
                    roomType: full,
                    availableRooms: 1,
                    nightlyRates: dates.map((date, index) => ({
                        date,
                        pricePerNight: prices[index],
                    })),
                    roomSubtotal: 4500000,
                },
            ],
            stay: { checkIn, checkOut, guests: 2, nights: 3, currency: 'VND' },
        });

        const tooManyGuests = await fetch(
            `${baseUrl}/api/v1/availability?checkIn=${checkIn}&checkOut=${checkOut}&guests=5`,
        );
        assert.deepEqual(await tooManyGuests.json(), {
            data: [],
            stay: { checkIn, checkOut, guests: 5, nights: 3, currency: 'VND' },
        });

        const groupUrl = `${baseUrl}/api/v1/availability?checkIn=${checkIn}&checkOut=${checkOut}`;
        const group = await fetch(groupUrl + '&guests=5&rooms=2');
        assert.equal(group.status, 200);
        const groupResult = await group.json();
        assert.equal(groupResult.stay.rooms, 2);
        assert.ok(
            groupResult.data.some(
                (entry: { roomType: { id: number } }) => entry.roomType.id === cheaper.id,
            ),
        );
        assert.ok(
            groupResult.data.some(
                (entry: { roomType: { maxGuests: number } }) => entry.roomType.maxGuests === 1,
            ),
        );
        const insufficientCapacity = await fetch(groupUrl + '&guests=20&rooms=2');
        assert.equal(insufficientCapacity.status, 200);
        assert.deepEqual((await insufficientCapacity.json()).data, []);
        assert.equal((await fetch(groupUrl + '&guests=5&rooms=5')).status, 422);

        const missingDay = addCalendarDays(checkOut, 100);
        const outsideHorizon = await fetch(
            `${baseUrl}/api/v1/availability?checkIn=${missingDay}&checkOut=${addCalendarDays(missingDay, 1)}`,
        );
        assert.deepEqual(await outsideHorizon.json(), {
            data: [],
            stay: {
                checkIn: missingDay,
                checkOut: addCalendarDays(missingDay, 1),
                guests: 1,
                nights: 1,
                currency: 'VND',
            },
        });

        await assert.rejects(
            database.prisma.roomInventoryDay.update({
                where: {
                    roomTypeId_stayDate: { roomTypeId: full.id, stayDate: toCalendarDate(checkIn) },
                },
                data: { blocked: 4 },
            }),
        );
        await assert.rejects(
            database.prisma.roomDailyRate.update({
                where: {
                    roomTypeId_stayDate: { roomTypeId: full.id, stayDate: toCalendarDate(checkIn) },
                },
                data: { pricePerNight: -1 },
            }),
        );
    } finally {
        await database.prisma.roomDailyRate.deleteMany({
            where: { roomTypeId: { in: createdIds } },
        });
        await database.prisma.roomInventoryDay.deleteMany({
            where: { roomTypeId: { in: createdIds } },
        });
        await database.prisma.roomType.deleteMany({ where: { id: { in: createdIds } } });
    }
});

test('development seed is idempotent and preserves existing room edits', async () => {
    runPrisma(['db', 'seed']);
    const count = await database.prisma.roomType.count();
    const rateCount = await database.prisma.roomDailyRate.count();
    const inventoryCount = await database.prisma.roomInventoryDay.count();
    const standardBefore = await database.prisma.roomType.findUniqueOrThrow({
        where: { slug: 'standard-room' },
    });
    const seedDate = toCalendarDate(getPropertyDate());
    const dayKey = { roomTypeId_stayDate: { roomTypeId: standardBefore.id, stayDate: seedDate } };
    await database.prisma.roomDailyRate.update({ where: dayKey, data: { pricePerNight: 1234567 } });
    await database.prisma.roomInventoryDay.update({ where: dayKey, data: { allotment: 7 } });
    await database.prisma.roomType.update({
        where: { slug: 'standard-room' },
        data: { name: 'Edited Standard Room' },
    });

    runPrisma(['db', 'seed']);
    assert.equal(await database.prisma.roomType.count(), count);
    assert.equal(await database.prisma.roomDailyRate.count(), rateCount);
    assert.equal(await database.prisma.roomInventoryDay.count(), inventoryCount);
    assert.equal(
        (await database.prisma.roomDailyRate.findUniqueOrThrow({ where: dayKey })).pricePerNight,
        1234567,
    );
    assert.equal(
        (await database.prisma.roomInventoryDay.findUniqueOrThrow({ where: dayKey })).allotment,
        7,
    );
    const standard = await database.prisma.roomType.findUniqueOrThrow({
        where: { slug: 'standard-room' },
    });
    assert.equal(standard.name, 'Edited Standard Room');
});

test('booking schema enforces agreement and nightly allocation constraints', async (context) => {
    const pool = new pg.Pool({ connectionString: testUrl.toString(), max: 1 });
    try {
        await runBookingSchemaChecks(context, pool);
        assert.equal(await database.prisma.booking.count(), 0);
        runPrisma([
            'migrate',
            'diff',
            '--from-config-datasource',
            '--to-schema',
            'prisma/schema.prisma',
            '--exit-code',
        ]);
    } finally {
        await pool.end();
    }
});

test('notification intent and local worker preserve transactions, leases and delivery identity', async (context) => {
    await runNotificationChecks(context, database.prisma, testUrl.toString());
});

test('booking transactions allocate atomically across independent clients', async (context) => {
    await runBookingTransactionChecks(context, database.prisma, testUrl.toString(), baseUrl);
});

test('staff identity authenticates, rotates and revokes shared database sessions', async (context) => {
    await runIdentityChecks(context, database.prisma, testUrl.toString(), baseUrl);
});

test('administrator room-type management preserves catalogue and booking invariants', async (context) => {
    await runStaffRoomTypesChecks(context, database.prisma, testUrl.toString(), baseUrl);
});

test('staff booking reads authorize access and preserve accepted agreements', async (context) => {
    await runStaffBookingsChecks(context, database.prisma, baseUrl);
});
test('staff daily overview summarizes dated bookings and inventory with private staff access', async (context) => {
    await runStaffOverviewChecks(context, database.prisma, baseUrl);
});

test('staff cancellation releases allocations atomically and respects accepted policies', async (context) => {
    await runStaffCancellationChecks(context, database.prisma, testUrl.toString(), baseUrl);
});

test('Resend transport protects routing, retries, acceptance receipts and privacy without real sends', async (context) => {
    await runResendChecks(context, database.prisma);
});

test('deployment preserves frontend routing and shared booking abuse limits', async (context) => {
    await runDeploymentChecks(context, database.prisma, testUrl.toString());
});

test('guest booking access grants isolate credentials and serialize verification exchanges', async (context) => {
    await runBookingAccessChecks(context, database.prisma, testUrl.toString(), baseUrl);
});

test('verified guests cancel safely through the shared inventory transaction', async (context) => {
    await runGuestCancellationChecks(context, database.prisma, testUrl.toString(), baseUrl);
});

test('guest-management capability is public metadata without enabling private routes', async () => {
    const response = await fetch(`${baseUrl}/api/v1/bookings/access/status`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { data: { enabled: false } });
});
test('hotel conversations protect guest sessions, staff access and ordered idempotent messages', async (context) => {
    await runConversationChecks(context, database.prisma, testUrl.toString(), baseUrl);
});

test('realtime conversations enforce scoped subscriptions and recover persisted history', async (context) => {
    await runRealtimeChecks(context, database.prisma);
});

test('physical-room directory protects permissions, unique numbers and concurrent edits', async (context) => {
    await runPhysicalRoomChecks(context, database.prisma, testUrl.toString(), baseUrl);
});

test('booking stay operations serialize assignment, arrival, departure and no-show', async (context) => {
    await runBookingOperationsChecks(context, database.prisma, testUrl.toString(), baseUrl);
});

test('booking date amendments preserve agreements and atomically reallocate nightly capacity', async (context) => {
    await runBookingChangesChecks(context, database.prisma, testUrl.toString(), baseUrl);
});
test('booking payments enforce balances, authorization, retry safety and sandbox IPN integrity', async (context) => {
    await runPaymentChecks(context, database.prisma, baseUrl);
});

test('hotel service catalogue protects drafts and applies versioned publication', async () => {
    await runHotelServicesChecks(database.prisma, baseUrl);
});
