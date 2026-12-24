import assert from 'node:assert/strict';
import { test } from 'node:test';
import { physicalRoomsApi } from '../src/services/physical-rooms.ts';

const room = {
    id: 1,
    number: '101',
    floor: 1,
    roomTypeId: 2,
    roomType: { id: 2, name: 'Deluxe' },
    isActive: true,
    housekeepingStatus: 'UNKNOWN',
    version: 2,
    updatedAt: '2026-12-10T00:00:00Z',
};
const input = { number: '101', floor: 1, roomTypeId: 2, isActive: true };

test('physical room writes use Bearer authentication and optimistic versions', async () => {
    const original = globalThis.fetch;
    const calls = [];
    try {
        globalThis.fetch = async (url, options) => {
            calls.push({ url, ...options });
            return Response.json({ data: room });
        };
        await physicalRoomsApi.update('access', 1, input, 1);
        assert.deepEqual(JSON.parse(calls[0].body), { ...input, expectedVersion: 1 });
        assert.equal(calls[0].headers.Authorization, 'Bearer access');
        assert.equal(calls[0].cache, 'no-store');
        assert.equal(calls[0].method, 'PUT');
    } finally {
        globalThis.fetch = original;
    }
});
test('housekeeping saves use an explicit action and require the matching response', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async (url, options) => {
            assert.equal(url, '/api/v1/staff/physical-rooms/1/housekeeping');
            assert.equal(options.method, 'PATCH');
            assert.deepEqual(JSON.parse(options.body), { status: 'CLEANING', expectedVersion: 1 });
            return Response.json({ data: { ...room, housekeepingStatus: 'CLEANING' } });
        };
        assert.equal(
            (await physicalRoomsApi.updateHousekeeping('access', 1, 'CLEANING', 1))
                .housekeepingStatus,
            'CLEANING',
        );
        globalThis.fetch = async () => Response.json({ data: room });
        await assert.rejects(physicalRoomsApi.updateHousekeeping('access', 1, 'CLEANING', 1), {
            code: 'RESULT_UNKNOWN',
        });
    } finally {
        globalThis.fetch = original;
    }
});
test('directory responses reject inconsistent room types, ordering, filters and pagination', async () => {
    const original = globalThis.fetch;
    try {
        for (const data of [
            [{ ...room, roomType: { id: 3, name: 'Wrong type' } }],
            [room, room],
            [{ ...room, floor: 201 }],
            [{ ...room, isActive: false }],
        ]) {
            globalThis.fetch = async () =>
                Response.json({ data, pagination: { nextCursor: null } });
            await assert.rejects(physicalRoomsApi.list('access', 'ACTIVE'), {
                code: 'RESULT_UNKNOWN',
            });
        }
        globalThis.fetch = async () =>
            Response.json({ data: [room], pagination: { nextCursor: 1 } });
        await assert.rejects(physicalRoomsApi.list('access', 'ALL'), { code: 'RESULT_UNKNOWN' });
        globalThis.fetch = async () =>
            Response.json({ data: [room], pagination: { nextCursor: null } });
        await assert.rejects(physicalRoomsApi.list('access', 'ALL', 1), { code: 'RESULT_UNKNOWN' });
        const page = await physicalRoomsApi.list('access', 'ALL');
        assert.equal(page.data[0].number, '101');
    } finally {
        globalThis.fetch = original;
    }
});
test('uncertain saves are sent once and malformed acknowledgements cannot confirm a different room', async () => {
    const original = globalThis.fetch;
    let calls = 0;
    try {
        globalThis.fetch = async () => {
            calls++;
            throw new TypeError('lost response');
        };
        await assert.rejects(physicalRoomsApi.create('access', input), { code: 'RESULT_UNKNOWN' });
        assert.equal(calls, 1);
        globalThis.fetch = async () => Response.json({ code: 'INTERNAL_ERROR' }, { status: 500 });
        await assert.rejects(physicalRoomsApi.create('access', input), { code: 'RESULT_UNKNOWN' });
        globalThis.fetch = async () => Response.json({ data: { ...room, id: 2 } });
        await assert.rejects(physicalRoomsApi.update('access', 1, input, 1), {
            code: 'RESULT_UNKNOWN',
        });
        globalThis.fetch = async () => Response.json({ data: room });
        await assert.rejects(physicalRoomsApi.update('access', 1, input, 2), {
            code: 'RESULT_UNKNOWN',
        });
    } finally {
        globalThis.fetch = original;
    }
});

test('create acknowledgements must match the requested room before confirming a save', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () => Response.json({ data: { ...room, version: 1 } });
        assert.equal((await physicalRoomsApi.create('access', input)).number, '101');
        globalThis.fetch = async () => Response.json({ data: { ...room, version: 1, floor: 2 } });
        await assert.rejects(physicalRoomsApi.create('access', input), { code: 'RESULT_UNKNOWN' });
    } finally {
        globalThis.fetch = original;
    }
});
test('authorization failures survive malformed JSON and raw backend errors stay private', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () => new Response('not json', { status: 401 });
        await assert.rejects(physicalRoomsApi.list('access', 'ALL'), { status: 401 });
        globalThis.fetch = async () =>
            Response.json(
                { code: 'PHYSICAL_ROOM_CHANGED', message: 'raw SQL secret' },
                { status: 409 },
            );
        await assert.rejects(
            physicalRoomsApi.update('access', 1, input, 1),
            (error) => error.code === 'PHYSICAL_ROOM_CHANGED' && !error.message.includes('SQL'),
        );
    } finally {
        globalThis.fetch = original;
    }
});
