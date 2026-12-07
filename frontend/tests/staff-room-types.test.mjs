import assert from 'node:assert/strict';
import { test } from 'node:test';
import { staffRoomTypesApi } from '../src/services/staff-room-types.ts';

const room = {
    id: 1,
    slug: 'garden-room',
    name: 'Garden Room',
    description: 'Fictional room.',
    pricePerNight: 500000,
    maxGuests: 2,
    isPublished: false,
    version: 4,
    updatedAt: '2026-12-07T00:00:00Z',
};
const input = {
    slug: room.slug,
    name: room.name,
    description: room.description,
    pricePerNight: room.pricePerNight,
    maxGuests: room.maxGuests,
};

test('catalogue mutations send the reviewed version and keep publication a separate action', async () => {
    const original = globalThis.fetch;
    const calls = [];
    try {
        globalThis.fetch = async (url, options) => {
            calls.push({ url, ...options });
            return Response.json({ data: room });
        };
        await staffRoomTypesApi.create('access', input);
        await staffRoomTypesApi.update('access', room.id, input, room.version);
        await staffRoomTypesApi.publication('access', room);
        assert.deepEqual(JSON.parse(calls[0].body), input);
        assert.deepEqual(JSON.parse(calls[1].body), { ...input, expectedVersion: 4 });
        assert.deepEqual(JSON.parse(calls[2].body), { isPublished: true, expectedVersion: 4 });
        assert.equal(calls[2].method, 'PATCH');
        assert.equal(calls[0].headers.Authorization, 'Bearer access');
        assert.ok(calls.every((call) => call.cache === 'no-store'));
    } finally {
        globalThis.fetch = original;
    }
});

test('save conflicts keep intentional codes and raw server errors are not exposed', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () =>
            Response.json(
                { code: 'ROOM_TYPE_CHANGED', message: 'Internal SQL text' },
                { status: 409 },
            );
        await assert.rejects(
            staffRoomTypesApi.update('access', 1, input, 4),
            (error) =>
                error.code === 'ROOM_TYPE_CHANGED' &&
                error.status === 409 &&
                !error.message.includes('SQL'),
        );
        globalThis.fetch = async () =>
            Response.json({ data: { ...room, version: -1 } }, { status: 201 });
        await assert.rejects(staffRoomTypesApi.create('access', input), { code: 'RESULT_UNKNOWN' });
    } finally {
        globalThis.fetch = original;
    }
});

test('uncertain writes are not automatically resubmitted by the HTTP client', async () => {
    const original = globalThis.fetch;
    let calls = 0;
    try {
        globalThis.fetch = async () => {
            calls++;
            throw new TypeError('Network lost');
        };
        await assert.rejects(staffRoomTypesApi.create('access', input), { code: 'RESULT_UNKNOWN' });
        assert.equal(calls, 1);
    } finally {
        globalThis.fetch = original;
    }
});
