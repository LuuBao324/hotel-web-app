import type { AvailableRoom } from '../types/availability';
import { isRecord } from '../services/bookings.ts';

export interface ChosenRoom {
    roomTypeId: number;
    guests: number;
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
        value.guests <= 20
    );
}

const cartKey = 'serein.room-cart.v1';

export function readRoomCart(stayKey: string): ChosenRoom[] {
    try {
        const raw = sessionStorage.getItem(cartKey);
        const value: unknown = raw ? JSON.parse(raw) : null;
        if (
            !isRecord(value) ||
            value.stayKey !== stayKey ||
            !Array.isArray(value.rooms) ||
            value.rooms.length > 4 ||
            !value.rooms.every(isChosenRoom)
        )
            return [];
        return value.rooms;
    } catch {
        return [];
    }
}

export function saveRoomCart(stayKey: string, rooms: ChosenRoom[]): void {
    try {
        sessionStorage.setItem(cartKey, JSON.stringify({ stayKey, rooms }));
    } catch {
        // Cart browsing can still continue in memory.
    }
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
