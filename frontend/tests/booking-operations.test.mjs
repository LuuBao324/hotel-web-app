import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookingOperationsApi } from '../src/services/booking-operations.ts';
import { isBookingStatus, bookingStatusLabel } from '../src/services/booking-status.ts';

const id = '4f396475-b31d-4f4c-b56f-9a45ef942213';
const operation = {
    operationId: 'aecc5cc7-a422-4f07-b7f0-8d83670ae051',
    expectedVersion: 3,
    action: 'CHECK_IN',
    reason: 'Identity reviewed at reception.',
};
const receipt = {
    bookingId: id,
    operationId: operation.operationId,
    action: operation.action,
    version: 4,
    assignedRoomId: 1,
    status: 'CHECKED_IN',
};
test('stay operations send the reviewed version and immutable operation key without automatic retries', async () => {
    const original = globalThis.fetch;
    const calls = [];
    try {
        globalThis.fetch = async (url, options) => {
            calls.push({ url, ...options });
            return Response.json({ data: receipt });
        };
        assert.equal(
            (await bookingOperationsApi.apply('private', id, operation)).status,
            'CHECKED_IN',
        );
        assert.deepEqual(JSON.parse(calls[0].body), operation);
        assert.equal(calls[0].headers.Authorization, 'Bearer private');
        assert.equal(calls[0].cache, 'no-store');
        globalThis.fetch = async () => {
            calls.push({});
            throw new Error('lost response');
        };
        await assert.rejects(bookingOperationsApi.apply('private', id, operation), {
            code: 'RESULT_UNKNOWN',
        });
        assert.equal(calls.length, 2);
    } finally {
        globalThis.fetch = original;
    }
});
test('malformed or mismatched operation acknowledgements cannot confirm a save', async () => {
    const original = globalThis.fetch;
    try {
        for (const change of [
            { bookingId: 'other' },
            { operationId: 'other' },
            { version: 3 },
            { action: 'CHECK_OUT' },
            { status: 'PENDING' },
            { status: 'CHECKED_OUT' },
            { assignedRoomId: null },
            { assignedRoomId: -1 },
        ]) {
            globalThis.fetch = async () => Response.json({ data: { ...receipt, ...change } });
            await assert.rejects(bookingOperationsApi.apply('private', id, operation), {
                code: 'RESULT_UNKNOWN',
            });
        }
    } finally {
        globalThis.fetch = original;
    }
});
test('room options reject repeated IDs, backward cursors and malformed pagination', async () => {
    const original = globalThis.fetch;
    const room = { id: 1, number: '101', floor: 1 };
    try {
        for (const response of [
            { data: [room, room], nextCursor: null },
            { data: [room], nextCursor: 1 },
            { data: [{ ...room, floor: 1.2 }], nextCursor: null },
        ]) {
            globalThis.fetch = async () => Response.json(response);
            await assert.rejects(bookingOperationsApi.rooms('private', id), {
                code: 'RESULT_UNKNOWN',
            });
        }
        globalThis.fetch = async () => Response.json({ data: [room], nextCursor: null });
        await assert.rejects(bookingOperationsApi.rooms('private', id, 1), {
            code: 'RESULT_UNKNOWN',
        });
        assert.equal((await bookingOperationsApi.rooms('private', id)).data[0].number, '101');
    } finally {
        globalThis.fetch = original;
    }
});
test('operation errors retain authentication status and do not expose raw backend text', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () => new Response('expired', { status: 401 });
        await assert.rejects(bookingOperationsApi.apply('private', id, operation), { status: 401 });
        globalThis.fetch = async () =>
            Response.json({ code: 'BOOKING_CHANGED', message: 'raw SQL secret' }, { status: 409 });
        await assert.rejects(
            bookingOperationsApi.apply('private', id, operation),
            (error) => error.code === 'BOOKING_CHANGED' && !error.message.includes('SQL'),
        );
        globalThis.fetch = async () => Response.json({ code: 'ROOM_NOT_READY' }, { status: 409 });
        await assert.rejects(bookingOperationsApi.apply('private', id, operation), {
            status: 409,
            code: 'ROOM_NOT_READY',
            message: 'Set the assigned room to Ready in Physical rooms, then try check-in again.',
        });
        globalThis.fetch = async () => Response.json({ code: 'INTERNAL_ERROR' }, { status: 500 });
        await assert.rejects(bookingOperationsApi.apply('private', id, operation), {
            code: 'RESULT_UNKNOWN',
        });
        assert.equal(isBookingStatus('CHECKED_OUT'), true);
        assert.equal(isBookingStatus('PENDING'), false);
        assert.equal(bookingStatusLabel('NO_SHOW'), 'No-show');
    } finally {
        globalThis.fetch = original;
    }
});
