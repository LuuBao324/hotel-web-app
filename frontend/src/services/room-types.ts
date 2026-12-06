import type { RoomType } from '../types/room';

function isRoomType(value: unknown): value is RoomType {
    if (typeof value !== 'object' || value === null) {
        return false;
    }

    return (
        'id' in value &&
        typeof value.id === 'number' &&
        'name' in value &&
        typeof value.name === 'string' &&
        'description' in value &&
        typeof value.description === 'string' &&
        'pricePerNight' in value &&
        typeof value.pricePerNight === 'number' &&
        'maxGuests' in value &&
        typeof value.maxGuests === 'number'
    );
}

export async function fetchRoomTypes(
    guests: number = 1,
    signal?: AbortSignal,
): Promise<RoomType[]> {
    const query = new URLSearchParams({ guests: String(guests) });
    const timeout = AbortSignal.timeout(5000);
    const response = await fetch(`/api/v1/room-types?${query}`, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });

    if (!response.ok) {
        throw new Error('Our rooms are taking a little longer to load. Please try again.');
    }

    const result: unknown = await response.json();

    if (
        typeof result !== 'object' ||
        result === null ||
        !('data' in result) ||
        !Array.isArray(result.data) ||
        !result.data.every(isRoomType)
    ) {
        throw new Error('We could not load the room collection. Please try again.');
    }

    return result.data;
}

export async function fetchRoomType(id: number, signal?: AbortSignal): Promise<RoomType | null> {
    const timeout = AbortSignal.timeout(5000);
    const response = await fetch(`/api/v1/room-types/${id}`, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });

    if (response.status === 404) {
        return null;
    }

    if (!response.ok) {
        throw new Error('Could not load this room. Please try again.');
    }

    const result: unknown = await response.json();

    if (
        typeof result !== 'object' ||
        result === null ||
        !('data' in result) ||
        !isRoomType(result.data)
    ) {
        throw new Error('The API returned invalid room data.');
    }

    return result.data;
}
