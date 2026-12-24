import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { hash, argon2id } from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { createPhysicalRoomsService } from '../../src/modules/physical-rooms/physical-rooms.service.js';

export async function runPhysicalRoomChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    baseUrl: string,
) {
    const secret = process.env.STAFF_JWT_SECRET;
    assert.ok(secret);
    const password = 'Fictional-physical-room-2027';
    const passwordHash = await hash(password, { type: argon2id });
    const admin = await database.staffUser.create({
        data: { normalizedEmail: 'physical-admin@example.test', passwordHash, role: 'ADMIN' },
    });
    const receptionist = await database.staffUser.create({
        data: {
            normalizedEmail: 'physical-reception@example.test',
            passwordHash,
            role: 'RECEPTIONIST',
        },
    });
    const identity = createIdentityService(database, secret);
    const adminToken = (
        await identity.login({ email: admin.normalizedEmail, password }, 'physical-tests')
    ).accessToken;
    const receptionToken = (
        await identity.login({ email: receptionist.normalizedEmail, password }, 'physical-tests')
    ).accessToken;
    const type = await database.roomType.create({
        data: {
            slug: 'physical-test-room',
            name: 'Physical Room Test Type',
            description: 'Fictional test only.',
            pricePerNight: 1000000,
            maxGuests: 2,
        },
    });
    const secondType = await database.roomType.create({
        data: {
            slug: 'physical-test-suite',
            name: 'Physical Room Test Suite',
            description: 'Fictional test only.',
            pricePerNight: 2000000,
            maxGuests: 3,
        },
    });
    const input = { number: 'P101', floor: 1, roomTypeId: type.id, isActive: true };
    const service = createPhysicalRoomsService(database);
    const otherDatabase = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url, max: 2 }),
    });
    const otherService = createPhysicalRoomsService(otherDatabase);
    let id = 0;
    function request(
        method: string,
        path = '',
        body?: unknown,
        token: string | null = adminToken,
        origin = 'http://127.0.0.1:5173',
    ) {
        return fetch(`${baseUrl}/api/v1/staff/physical-rooms${path}`, {
            method,
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...(body ? { 'Content-Type': 'application/json', Origin: origin } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
        });
    }
    try {
        await context.test(
            'staff-only reads and ADMIN-only writes enforce server permissions and origin',
            async () => {
                for (const [method, path, body] of [
                    ['GET', '', undefined],
                    ['GET', '/1', undefined],
                    ['POST', '', input],
                    ['PUT', '/1', { ...input, expectedVersion: 1 }],
                ] as const) {
                    assert.equal((await request(method, path, body, null)).status, 401);
                    if (method !== 'GET')
                        assert.equal(
                            (await request(method, path, body, receptionToken)).status,
                            403,
                        );
                }
                const response = await request('GET', '', undefined, receptionToken);
                assert.equal(response.status, 200);
                assert.equal(response.headers.get('cache-control'), 'no-store');
                assert.match(response.headers.get('vary') ?? '', /Authorization/);
                assert.equal(
                    (await request('POST', '', input, adminToken, 'https://untrusted.example'))
                        .status,
                    403,
                );
            },
        );
        await context.test(
            'room creation canonicalizes numbers, links a real type and keeps numbers unique even when inactive',
            async () => {
                const response = await request('POST', '', { ...input, number: ' p101 ' });
                assert.equal(response.status, 201);
                const { data } = await response.json();
                id = data.id;
                assert.equal(data.number, 'P101');
                assert.equal(data.version, 1);
                assert.equal(data.housekeepingStatus, 'UNKNOWN');
                assert.deepEqual(data.roomType, { id: type.id, name: type.name });
                const duplicate = await request('POST', '', { ...input, isActive: false });
                assert.equal(duplicate.status, 409);
                assert.equal((await duplicate.json()).code, 'ROOM_NUMBER_CONFLICT');
            },
        );
        await context.test(
            'strict API inputs reject invalid numbers, floors, types, versions and unknown fields',
            async () => {
                for (const body of [
                    { ...input, number: '<script>' },
                    { ...input, number: 'A'.repeat(13) },
                    { ...input, floor: 201 },
                    { ...input, floor: -6 },
                    { ...input, floor: 1.5 },
                    { ...input, floor: '1' },
                    { ...input, roomTypeId: 0 },
                    { ...input, assignedBookingId: 'untrusted' },
                ]) {
                    assert.equal((await request('POST', '', body)).status, 422);
                }
                assert.equal((await request('POST', '?token=secret', input)).status, 422);
                assert.equal(
                    (
                        await request('POST', '', {
                            ...input,
                            number: 'UNKNOWN',
                            roomTypeId: 2147483647,
                        })
                    ).status,
                    422,
                );
                assert.equal(
                    (await request('PUT', `/${id}`, { ...input, expectedVersion: 0 })).status,
                    422,
                );
                for (const path of [
                    '/0',
                    '/not-a-number',
                    '?cursor=0',
                    '?limit=51',
                    '?state=DIRTY',
                    '?roomTypeId=0',
                    '?limit=1&limit=2',
                    '?unexpected=1',
                ]) {
                    assert.equal((await request('GET', path)).status, 422);
                }
                assert.equal((await request('GET', '/2147483647')).status, 404);
                assert.equal((await request('DELETE', `/${id}`, {})).status, 404);
            },
        );
        await context.test(
            'edits preserve history records and do not silently change nightly inventory or bookings',
            async () => {
                const inventoryBefore = await database.roomInventoryDay.findMany({
                    orderBy: [{ roomTypeId: 'asc' }, { stayDate: 'asc' }],
                });
                const bookingCount = await database.booking.count();
                const response = await request('PUT', `/${id}`, {
                    ...input,
                    number: 'P101-A',
                    floor: 0,
                    roomTypeId: secondType.id,
                    isActive: false,
                    expectedVersion: 1,
                });
                assert.equal(response.status, 200);
                const { data } = await response.json();
                assert.equal(data.version, 2);
                assert.equal(data.isActive, false);
                assert.equal(data.roomTypeId, secondType.id);
                assert.equal(
                    (await request('GET', `/${id}`, undefined, receptionToken)).status,
                    200,
                );
                const duplicate = await request('POST', '', { ...input, number: 'P101-A' });
                assert.equal(duplicate.status, 409);
                assert.deepEqual(
                    await database.roomInventoryDay.findMany({
                        orderBy: [{ roomTypeId: 'asc' }, { stayDate: 'asc' }],
                    }),
                    inventoryBefore,
                );
                assert.equal(await database.booking.count(), bookingCount);
            },
        );
        await context.test(
            'inbox-style keyset pagination and filters return every matching room once',
            async () => {
                await service.create({ ...input, number: 'P201' }, admin.id);
                await service.create({ ...input, number: 'P202' }, admin.id);
                const first = await request('GET', '?limit=1');
                const page = await first.json();
                assert.equal(page.data.length, 1);
                assert.equal(page.pagination.nextCursor, page.data[0].id);
                const second = await (
                    await request('GET', `?limit=1&cursor=${page.pagination.nextCursor}`)
                ).json();
                assert.ok(second.data[0].id < page.data[0].id);
                const active = await (
                    await request('GET', `?state=ACTIVE&roomTypeId=${type.id}`)
                ).json();
                assert.equal(active.data.length, 2);
                assert.ok(
                    active.data.every(
                        (room: { isActive: boolean; roomTypeId: number }) =>
                            room.isActive && room.roomTypeId === type.id,
                    ),
                );
                const inactive = await (await request('GET', '?state=INACTIVE')).json();
                assert.deepEqual(
                    inactive.data.map((room: { id: number }) => room.id),
                    [id],
                );
            },
        );
        await context.test(
            'independent database writers cannot overwrite the same reviewed room version',
            async () => {
                const outcomes = await Promise.allSettled([
                    service.update(
                        id,
                        { ...input, number: 'P-RACE-A', expectedVersion: 2 },
                        admin.id,
                    ),
                    otherService.update(
                        id,
                        { ...input, number: 'P-RACE-B', expectedVersion: 2 },
                        admin.id,
                    ),
                ]);
                assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
                const failure = outcomes.find((result) => result.status === 'rejected');
                assert.ok(failure?.status === 'rejected');
                assert.equal(failure.reason.code, 'PHYSICAL_ROOM_CHANGED');
                assert.equal((await service.detail(id)).version, 3);
            },
        );
        await context.test(
            'duplicate update rolls back all fields and a fresh create race has exactly one winner',
            async () => {
                const before = await service.detail(id);
                await assert.rejects(
                    service.update(
                        id,
                        { ...input, number: 'P201', floor: 8, expectedVersion: before.version },
                        admin.id,
                    ),
                    { code: 'ROOM_NUMBER_CONFLICT' },
                );
                assert.deepEqual(await service.detail(id), before);
                const outcomes = await Promise.allSettled([
                    service.create({ ...input, number: 'P-UNIQUE' }, admin.id),
                    otherService.create({ ...input, number: 'P-UNIQUE' }, admin.id),
                ]);
                assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
                assert.equal(
                    await database.physicalRoom.count({ where: { number: 'P-UNIQUE' } }),
                    1,
                );
            },
        );
        await context.test(
            'database constraints reject invalid records and preserve referenced room types',
            async () => {
                for (const data of [
                    { ...input, number: 'lowercase' },
                    { ...input, number: 'BAD-FLOOR', floor: 201 },
                    { ...input, number: 'BAD-VERSION', version: 0 },
                ]) {
                    await assert.rejects(database.physicalRoom.create({ data }));
                }
                await assert.rejects(database.roomType.delete({ where: { id: type.id } }));
            },
        );
        await context.test(
            'active rooms accept versioned housekeeping updates from staff',
            async () => {
                const room = await service.create({ ...input, number: 'P-HOUSE' }, admin.id);
                const path = `/${room.id}/housekeeping`;
                const dirty = { status: 'DIRTY', expectedVersion: room.version };
                assert.equal((await request('PATCH', path, dirty, null)).status, 401);
                assert.equal(
                    (
                        await request(
                            'PATCH',
                            path,
                            dirty,
                            receptionToken,
                            'https://untrusted.example',
                        )
                    ).status,
                    403,
                );
                assert.equal(
                    (await request('PATCH', path, { ...dirty, status: 'UNKNOWN' }, receptionToken))
                        .status,
                    422,
                );
                assert.equal(
                    (await request('PATCH', path, { ...dirty, floor: 3 }, receptionToken)).status,
                    422,
                );
                const choices = await Promise.all([
                    request('PATCH', path, dirty, receptionToken),
                    request('PATCH', path, { ...dirty, status: 'CLEANING' }),
                ]);
                assert.deepEqual(choices.map((response) => response.status).sort(), [200, 409]);
                const stale = choices.find((response) => response.status === 409);
                assert.equal((await stale?.json()).code, 'PHYSICAL_ROOM_CHANGED');
                const latest = await service.detail(room.id);
                assert.equal(latest.version, room.version + 1);
                const ready = await request(
                    'PATCH',
                    path,
                    { status: 'READY', expectedVersion: latest.version },
                    receptionToken,
                );
                assert.equal(ready.status, 200);
                assert.equal((await ready.json()).data.housekeepingStatus, 'READY');
                const inactive = await service.update(
                    room.id,
                    {
                        ...input,
                        number: room.number,
                        isActive: false,
                        expectedVersion: latest.version + 1,
                    },
                    admin.id,
                );
                const denied = await request(
                    'PATCH',
                    path,
                    { ...dirty, expectedVersion: inactive.version },
                    receptionToken,
                );
                assert.equal(denied.status, 409);
                assert.equal((await denied.json()).code, 'ROOM_INACTIVE');
                assert.equal((await service.detail(room.id)).housekeepingStatus, 'READY');
            },
        );
        await context.test(
            'disabled and demoted staff cannot reuse issued tokens or call write services',
            async () => {
                await database.staffUser.update({
                    where: { id: admin.id },
                    data: { role: 'RECEPTIONIST' },
                });
                assert.equal(
                    (await request('POST', '', { ...input, number: 'DENIED' })).status,
                    403,
                );
                await assert.rejects(service.create({ ...input, number: 'DENIED' }, admin.id), {
                    code: 'FORBIDDEN',
                });
                await database.staffUser.update({
                    where: { id: receptionist.id },
                    data: { isActive: false },
                });
                assert.equal((await request('GET', '', undefined, receptionToken)).status, 401);
            },
        );
    } finally {
        await otherDatabase.$disconnect();
    }
}
