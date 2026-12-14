import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eligibleRoomOptions } from '../src/utils/room-selection.ts';

function room(id, capacity, stock) {
    return {
        roomType: { id, maxGuests: capacity },
        availableRooms: stock,
    };
}

test('each room choice leaves enough capacity for the remaining slots', () => {
    const standard = room(1, 2, 4);
    const deluxe = room(2, 3, 2);
    const single = room(3, 1, 2);
    const stock = [standard, deluxe, single];

    assert.deepEqual(eligibleRoomOptions(stock, [], 2, 5), [standard, deluxe]);
    assert.deepEqual(eligibleRoomOptions(stock, [1], 2, 5), [deluxe]);
    assert.deepEqual(eligibleRoomOptions(stock, [1], 2, 4), [standard, deluxe]);
});

test('a room type can be repeated only while it has stock', () => {
    const suite = room(1, 4, 1);
    const standard = room(2, 2, 2);

    assert.deepEqual(eligibleRoomOptions([suite, standard], [1], 2, 6), [standard]);
    assert.deepEqual(eligibleRoomOptions([suite, standard], [1], 2, 7), []);
    assert.deepEqual(eligibleRoomOptions([standard], [2], 2, 4), [standard]);
});

test('per-room guest counts cannot exceed room capacity or leave guests unassigned', () => {
    const standard = room(1, 2, 4);
    const deluxe = room(2, 3, 2);
    const stock = [standard, deluxe];

    assert.deepEqual(
        eligibleRoomOptions(stock, [], 2, 5, { selectedGuests: 0, currentGuests: 2 }),
        stock,
    );
    assert.deepEqual(
        eligibleRoomOptions(stock, [], 2, 5, { selectedGuests: 0, currentGuests: 3 }),
        [deluxe],
    );
    assert.deepEqual(
        eligibleRoomOptions(stock, [], 2, 5, { selectedGuests: 0, currentGuests: 4 }),
        [],
    );
    assert.deepEqual(
        eligibleRoomOptions(stock, [1], 2, 5, { selectedGuests: 2, currentGuests: 2 }),
        [],
    );
    assert.deepEqual(
        eligibleRoomOptions(stock, [1], 2, 5, { selectedGuests: 2, currentGuests: 3 }),
        [deluxe],
    );
});
