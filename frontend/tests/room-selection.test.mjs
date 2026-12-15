import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    eligibleRoomOptions,
    readRoomCart,
    roomCartLocation,
    saveRoomCart,
    validRoomSelection,
    planExtraRoom,
    roomParties,
} from '../src/utils/room-selection.ts';
import { defaultStay } from '../src/utils/stay.ts';

function room(id, capacity, stock) {
    return {
        roomType: { id, maxGuests: capacity },
        availableRooms: stock,
    };
}

test('adding a room preserves existing guest assignments and validates the whole stay', () => {
    const original = {
        stay: { ...defaultStay(), guests: 3, children: 1 },
        roomCount: 1,
        preferredRoomId: null,
        rooms: [{ roomTypeId: 1, guests: 3 }],
    };
    const newRoom = { ...defaultStay(), checkOut: '2027-01-01', guests: 2, children: 1 };
    const plan = planExtraRoom(original, newRoom);
    assert.equal(plan.roomCount, 2);
    assert.equal(plan.stay.checkOut, newRoom.checkOut);
    assert.equal(plan.stay.guests, 5);
    assert.equal(plan.stay.children, 2);
    assert.deepEqual(plan.rooms, [{ roomTypeId: 1, guests: 3, children: 1 }]);
    const rooms = [...plan.rooms, { roomTypeId: 2, guests: 2, children: 1 }];
    assert.deepEqual(validRoomSelection([room(1, 3, 1), room(2, 2, 1)], { ...plan, rooms }), rooms);
    assert.deepEqual(validRoomSelection([room(2, 2, 1)], { ...plan, rooms }), []);
    assert.deepEqual(roomParties(rooms, 2), rooms);
    assert.deepEqual(original.rooms, [{ roomTypeId: 1, guests: 3 }]);
});

test('a persisted cart retains its current stay and room removals', () => {
    const saved = new Map();
    globalThis.sessionStorage = {
        getItem: (key) => saved.get(key) ?? null,
        setItem: (key, value) => saved.set(key, value),
        removeItem: (key) => saved.delete(key),
    };
    try {
        const draft = {
            stay: { ...defaultStay(), guests: 3, children: 1 },
            roomCount: 2,
            preferredRoomId: null,
            rooms: [
                { roomTypeId: 1, guests: 2 },
                { roomTypeId: 2, guests: 1 },
            ],
        };
        saveRoomCart(draft);
        assert.deepEqual(readRoomCart(), draft);
        assert.equal(roomCartLocation(draft, 'checkout').query.children, '1');
        const stock = [room(1, 2, 1), room(2, 2, 1)];
        assert.deepEqual(validRoomSelection(stock, draft), draft.rooms);
        const repeated = { ...draft, rooms: [draft.rooms[0], { roomTypeId: 1, guests: 1 }] };
        assert.deepEqual(validRoomSelection(stock, repeated), [draft.rooms[0]]);
        saveRoomCart({ ...draft, rooms: [] });
        assert.deepEqual(readRoomCart()?.rooms, []);
        saveRoomCart(null);
        assert.equal(readRoomCart(), null);
    } finally {
        delete globalThis.sessionStorage;
    }
});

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
