import assert from 'node:assert/strict';
import { argon2id, hash } from 'argon2';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';

export async function runHotelServicesChecks(database: PrismaClient, baseUrl: string) {
    const secret = process.env.STAFF_JWT_SECRET;
    assert.ok(secret);
    const password = 'Fictional-catalogue-staff-2027';
    const passwordHash = await hash(password, { type: argon2id });
    const identity = createIdentityService(database, secret);
    async function token(role: 'ADMIN' | 'RECEPTIONIST') {
        const email = `hotel-services-${role.toLowerCase()}@example.test`;
        await database.staffUser.create({ data: { normalizedEmail: email, passwordHash, role } });
        return (await identity.login({ email, password }, 'hotel-services-checks')).accessToken;
    }
    const admin = await token('ADMIN');
    const receptionist = await token('RECEPTIONIST');
    const path = `${baseUrl}/api/v1/hotel-services`;
    const staffPath = `${baseUrl}/api/v1/staff/hotel-services`;
    const origin = 'http://127.0.0.1:5173';
    const sample = {
        name: 'Breakfast in the courtyard',
        description: 'Hotel breakfast from 06:30.',
        priceVnd: 175000,
        unit: 'PER_GUEST',
    };
    function staffCall(
        method: string,
        suffix = '',
        body?: unknown,
        bearer: string | null = admin,
        requestOrigin = origin,
    ) {
        return fetch(staffPath + suffix, {
            method,
            headers: {
                ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
                ...(body ? { 'Content-Type': 'application/json', Origin: requestOrigin } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
        });
    }
    async function visible() {
        const response = await fetch(path);
        assert.equal(response.status, 200);
        return (await response.json()).data;
    }
    assert.deepEqual(await visible(), []);
    assert.equal((await staffCall('GET', '', undefined, null)).status, 401);
    assert.equal((await staffCall('GET', '', undefined, receptionist)).status, 403);
    assert.equal((await staffCall('POST', '', sample, receptionist)).status, 403);
    assert.equal(
        (await staffCall('POST', '', sample, admin, 'https://untrusted.example')).status,
        403,
    );
    assert.equal((await fetch(path + '?cursor=0')).status, 422);
    for (const body of [
        { ...sample, priceVnd: 12.5 },
        { ...sample, priceVnd: -1 },
        { ...sample, isPublished: true },
        { ...sample, advanceNoticeDays: -1 },
        { ...sample, dailyCapacity: 0 },
        { ...sample, department: 'FINANCE' },
        { ...sample, dailyCapacity: 10001 },
        { ...sample, dailyCapacity: 1.5 },
        { ...sample, advanceNoticeDays: 366 },
        { ...sample, advanceNoticeDays: 1.5 },
    ]) {
        assert.equal((await staffCall('POST', '', body)).status, 422);
    }

    const create = await staffCall('POST', '', sample);
    assert.equal(create.status, 201);
    assert.equal(create.headers.get('cache-control'), 'no-store');
    const draft = (await create.json()).data;
    assert.equal(draft.version, 1);
    assert.equal(draft.advanceNoticeDays, 0);
    assert.equal(draft.dailyCapacity, null);
    assert.equal(draft.department, null);
    assert.equal(draft.isPublished, false);
    assert.deepEqual(await visible(), []);
    const staffList = await staffCall('GET');
    assert.equal(staffList.status, 200);
    const staffRows: { id: number }[] = (await staffList.json()).data;
    assert.deepEqual(
        staffRows.find((item) => item.id === draft.id),
        draft,
    );

    const id = `/${draft.id}`;
    const edit = {
        ...sample,
        priceVnd: 185000,
        advanceNoticeDays: 2,
        dailyCapacity: 30,
        department: 'FOOD_AND_BEVERAGE',
        expectedVersion: 1,
    };
    const edits = await Promise.all([
        staffCall('PUT', id, edit),
        staffCall('PUT', id, { ...edit, priceVnd: 195000 }),
    ]);
    assert.deepEqual(edits.map((result) => result.status).sort(), [200, 409]);
    const winner = (await edits.find((result) => result.status === 200)?.json()).data;
    assert.equal(winner.version, 2);
    assert.equal(winner.advanceNoticeDays, 2);
    assert.equal(winner.dailyCapacity, 30);
    assert.equal(winner.department, 'FOOD_AND_BEVERAGE');
    assert.equal(
        (await staffCall('PATCH', id + '/publication', { isPublished: true, expectedVersion: 1 }))
            .status,
        409,
    );
    const published = await staffCall('PATCH', id + '/publication', {
        isPublished: true,
        expectedVersion: 2,
    });
    assert.equal(published.status, 200);
    assert.equal((await published.json()).data.version, 3);
    assert.deepEqual(await visible(), [
        { id: draft.id, ...sample, priceVnd: winner.priceVnd, advanceNoticeDays: 2 },
    ]);

    const hidden = await staffCall('PATCH', id + '/publication', {
        isPublished: false,
        expectedVersion: 3,
    });
    assert.equal(hidden.status, 200);
    assert.deepEqual(await visible(), []);
    const clear = await staffCall('PUT', id, {
        ...sample,
        priceVnd: winner.priceVnd,
        dailyCapacity: null,
        department: null,
        expectedVersion: 4,
    });
    assert.equal(clear.status, 200);
    const cleared = (await clear.json()).data;
    assert.equal(cleared.dailyCapacity, null);
    assert.equal(cleared.department, null);
    assert.equal(
        (await database.hotelService.findUniqueOrThrow({ where: { id: draft.id } })).priceVnd,
        winner.priceVnd,
    );
}
