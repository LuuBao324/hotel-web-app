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
    cleaningTasks: [],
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

test('maintenance confirms the requested range and exposes a safe reservation conflict', async () => {
    const original = globalThis.fetch;
    const signal = new AbortController().signal;
    const input = { startDate: '2026-12-24', endDate: '2026-12-26', reason: 'HVAC service' };
    const block = { ...input, id: '432d13bb-352a-4979-a19a-c4ec7dde4781' };
    try {
        globalThis.fetch = async (url, options) => {
            assert.equal(url, '/api/v1/staff/physical-rooms/1/maintenance');
            assert.equal(options.method, 'POST');
            assert.deepEqual(JSON.parse(options.body), input);
            return Response.json({ data: block }, { status: 201 });
        };
        assert.deepEqual(
            await physicalRoomsApi.scheduleMaintenance('access', 1, input, signal),
            block,
        );

        globalThis.fetch = async () =>
            Response.json(
                {
                    code: 'MAINTENANCE_BOOKING_CONFLICT',
                    fieldErrors: {
                        reference: ['H-AB012'],
                        checkIn: ['2026-12-24'],
                        checkOut: ['2026-12-27'],
                        roomPosition: ['2'],
                    },
                },
                { status: 409 },
            );
        await assert.rejects(physicalRoomsApi.scheduleMaintenance('access', 1, input, signal), {
            code: 'MAINTENANCE_BOOKING_CONFLICT',
            booking: {
                reference: 'H-AB012',
                checkIn: '2026-12-24',
                checkOut: '2026-12-27',
                roomPosition: '2',
            },
        });
        globalThis.fetch = async (url, options) => {
            assert.equal(url, '/api/v1/staff/physical-rooms/1/maintenance/' + block.id + '/cancel');
            assert.equal(options.method, 'POST');
            return Response.json({ data: { id: 'another-block' } });
        };
        await assert.rejects(physicalRoomsApi.cancelMaintenance('access', 1, block.id, signal), {
            code: 'RESULT_UNKNOWN',
        });
    } finally {
        globalThis.fetch = original;
    }
});

test('checkout cleaning uses the room and task to claim and complete work', async () => {
    const original = globalThis.fetch;
    const task = {
        id: '479dc65f-4204-4304-883c-6aaec13c9d02',
        claimedById: 'staff-id',
        source: 'ROOM_MOVE',
    };
    const path = '/api/v1/staff/physical-rooms/1/cleaning-tasks/' + task.id + '/actions';
    try {
        globalThis.fetch = async (url, options) => {
            assert.equal(url, path);
            assert.equal(options.method, 'POST');
            assert.equal(options.headers.Authorization, 'Bearer access');
            assert.deepEqual(JSON.parse(options.body), { action: 'CLAIM' });
            return Response.json({
                data: { ...room, housekeepingStatus: 'CLEANING', cleaningTasks: [task] },
            });
        };
        const claimed = await physicalRoomsApi.applyCleaningTask('access', 1, task.id, 'CLAIM');
        assert.equal(claimed.housekeepingStatus, 'CLEANING');
        assert.deepEqual(claimed.cleaningTasks, [task]);
        globalThis.fetch = async (url, options) => {
            assert.equal(url, path);
            assert.deepEqual(JSON.parse(options.body), { action: 'COMPLETE' });
            return Response.json({
                data: { ...room, housekeepingStatus: 'READY', cleaningTasks: [] },
            });
        };
        const completed = await physicalRoomsApi.applyCleaningTask(
            'access',
            1,
            task.id,
            'COMPLETE',
        );
        assert.equal(completed.housekeepingStatus, 'READY');
        assert.deepEqual(completed.cleaningTasks, []);
    } finally {
        globalThis.fetch = original;
    }
});
