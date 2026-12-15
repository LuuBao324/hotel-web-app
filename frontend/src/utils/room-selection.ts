import type { AvailableRoom, StayQuery } from '../types/availability';
import { isRecord } from '../services/bookings.ts';
import { stayFromQuery, staySearchParams } from './stay.ts';

export interface ChosenRoom {
    roomTypeId: number;
    guests: number;
    children?: number;
}

function isChosenRoom(value: unknown): value is ChosenRoom {
    return (
        isRecord(value) &&
        typeof value.roomTypeId === 'number' &&
        Number.isInteger(value.roomTypeId) &&
        value.roomTypeId > 0 &&
        typeof value.guests === 'number' &&
        Number.isInteger(value.guests) &&
        value.guests >= 1 &&
        value.guests <= 20 &&
        (value.children === undefined ||
            (typeof value.children === 'number' &&
                Number.isInteger(value.children) &&
                value.children >= 0 &&
                value.children < value.guests))
    );
}

const cartKey = 'serein.room-cart.v1';

type CartStay = { stay: StayQuery; roomCount: number; preferredRoomId: number | null };
export type RoomCartDraft = CartStay & { rooms: ChosenRoom[] };

export function roomCartKey({ stay, roomCount, preferredRoomId }: CartStay): string {
    return JSON.stringify([stay, roomCount, preferredRoomId]);
}

export function readRoomCart(): RoomCartDraft | null {
    try {
        const raw = sessionStorage.getItem(cartKey);
        const value: unknown = raw ? JSON.parse(raw) : null;
        if (
            !isRecord(value) ||
            typeof value.stayKey !== 'string' ||
            !Array.isArray(value.rooms) ||
            value.rooms.length > 4 ||
            !value.rooms.every(isChosenRoom)
        )
            return null;
        const criteria: unknown = JSON.parse(value.stayKey);
        if (!Array.isArray(criteria) || criteria.length !== 3) return null;
        const [rawStay, roomCount, preferredRoomId] = criteria;
        if (
            !isRecord(rawStay) ||
            ![1, 2, 3, 4].includes(roomCount) ||
            (preferredRoomId !== null &&
                (!Number.isSafeInteger(preferredRoomId) || preferredRoomId < 1))
        )
            return null;
        const stay = stayFromQuery({
            checkIn: rawStay.checkIn,
            checkOut: rawStay.checkOut,
            guests: String(rawStay.guests),
            children: rawStay.children === undefined ? undefined : String(rawStay.children),
        });
        if (
            !stay ||
            value.rooms.length > roomCount ||
            stay.guests - (stay.children ?? 0) < roomCount
        )
            return null;
        return { stay, roomCount, preferredRoomId, rooms: value.rooms };
    } catch {
        return null;
    }
}

export function saveRoomCart(draft: RoomCartDraft | null): void {
    try {
        if (draft)
            sessionStorage.setItem(
                cartKey,
                JSON.stringify({ stayKey: roomCartKey(draft), rooms: draft.rooms }),
            );
        else sessionStorage.removeItem(cartKey);
    } catch {
        // Cart browsing can still continue in memory.
    }
}

export function roomCartLocation(draft: CartStay, view?: string) {
    return {
        name: 'booking',
        params: { id: 'group' },
        query: {
            ...staySearchParams(draft.stay, draft.roomCount),
            ...(draft.preferredRoomId === null
                ? {}
                : { preferredRoom: String(draft.preferredRoomId) }),
            ...(view ? { view } : {}),
        },
    };
}

export function cartPageLocation(draft?: CartStay | null) {
    return { name: 'room-cart', query: draft ? roomCartLocation(draft).query : {} };
}

export function roomParties(rooms: ChosenRoom[], children: number | undefined): ChosenRoom[] {
    if (children === undefined) return rooms;
    let remaining = Math.max(
        0,
        children - rooms.reduce((sum, room) => sum + (room.children ?? 0), 0),
    );
    return rooms.map((room) => {
        if (room.children !== undefined) return room;
        const assigned = Math.min(remaining, room.guests - 1);
        remaining -= assigned;
        return { ...room, children: assigned };
    });
}

export function planExtraRoom(draft: RoomCartDraft, roomStay: StayQuery): RoomCartDraft | null {
    if (
        draft.rooms.length !== draft.roomCount ||
        draft.roomCount >= 4 ||
        draft.stay.guests + roomStay.guests > 20
    )
        return null;
    return {
        stay: {
            checkIn: roomStay.checkIn,
            checkOut: roomStay.checkOut,
            guests: draft.stay.guests + roomStay.guests,
            children: (draft.stay.children ?? 0) + (roomStay.children ?? 0),
        },
        preferredRoomId: null,
        roomCount: draft.roomCount + 1,
        rooms: roomParties(draft.rooms, draft.stay.children ?? 0),
    };
}

export function optionsForRoomSlot(
    options: AvailableRoom[],
    draft: CartStay,
    previous: ChosenRoom[],
    guests: number,
) {
    return eligibleRoomOptions(
        options,
        previous.map((room) => room.roomTypeId),
        draft.roomCount,
        draft.stay.guests,
        {
            selectedGuests: previous.reduce((sum, room) => sum + room.guests, 0),
            currentGuests: guests,
        },
    );
}

export function validRoomSelection(options: AvailableRoom[], draft: RoomCartDraft): ChosenRoom[] {
    const valid: ChosenRoom[] = [];
    for (const room of draft.rooms) {
        if (
            !optionsForRoomSlot(options, draft, valid, room.guests).some(
                ({ roomType }) => roomType.id === room.roomTypeId,
            )
        )
            break;
        valid.push(room);
    }
    return valid;
}

export function eligibleRoomOptions(
    options: AvailableRoom[],
    selectedIds: number[],
    roomCount: number,
    guests: number,
    occupancy?: { selectedGuests: number; currentGuests: number },
): AvailableRoom[] {
    const slotsAfterChoice = roomCount - selectedIds.length - 1;
    if (slotsAfterChoice < 0) return [];
    const stock = options.map((entry) => ({
        entry,
        remaining:
            entry.availableRooms - selectedIds.filter((id) => id === entry.roomType.id).length,
    }));
    const currentCapacity = selectedIds.reduce(
        (sum, id) =>
            sum + (options.find((entry) => entry.roomType.id === id)?.roomType.maxGuests ?? 0),
        0,
    );
    const guestsForLater = occupancy
        ? guests - occupancy.selectedGuests - occupancy.currentGuests
        : null;
    if (
        guestsForLater !== null &&
        (guestsForLater < slotsAfterChoice || (slotsAfterChoice === 0 && guestsForLater !== 0))
    )
        return [];
    return stock
        .filter((candidate) => {
            if (candidate.remaining < 1) return false;
            if (occupancy && candidate.entry.roomType.maxGuests < occupancy.currentGuests)
                return false;
            const availableCapacities = stock
                .flatMap(({ entry, remaining }) =>
                    Array<number>(
                        Math.max(
                            0,
                            Math.min(
                                slotsAfterChoice,
                                remaining - Number(entry === candidate.entry),
                            ),
                        ),
                    ).fill(entry.roomType.maxGuests),
                )
                .sort((a, b) => b - a)
                .slice(0, slotsAfterChoice);
            const availableCapacity = availableCapacities.reduce(
                (sum, capacity) => sum + capacity,
                0,
            );
            return (
                availableCapacities.length === slotsAfterChoice &&
                availableCapacity >=
                    (guestsForLater ??
                        guests - currentCapacity - candidate.entry.roomType.maxGuests)
            );
        })
        .map(({ entry }) => entry);
}
