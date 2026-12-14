import type { AvailableRoom, AvailabilityResult, StayQuery } from '../types/availability';

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function whole(value: unknown, minimum = 0): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function availableRoom(value: unknown): value is AvailableRoom {
    if (!record(value) || !record(value.roomType) || !Array.isArray(value.nightlyRates))
        return false;
    const room = value.roomType;
    return (
        whole(room.id, 1) &&
        typeof room.name === 'string' &&
        typeof room.description === 'string' &&
        whole(room.maxGuests, 1) &&
        whole(value.availableRooms, 1) &&
        whole(value.roomSubtotal) &&
        value.nightlyRates.length > 0 &&
        value.nightlyRates.every(
            (rate: unknown) =>
                record(rate) &&
                typeof rate.date === 'string' &&
                /^\d{4}-\d{2}-\d{2}$/.test(rate.date) &&
                whole(rate.pricePerNight),
        )
    );
}

export async function fetchAvailability(
    query: StayQuery,
    signal: AbortSignal,
    roomCount?: number,
): Promise<AvailabilityResult> {
    const params = new URLSearchParams({
        checkIn: query.checkIn,
        checkOut: query.checkOut,
        guests: String(query.guests),
    });
    if (roomCount !== undefined) params.set('rooms', String(roomCount));
    const response = await fetch(`/api/v1/availability?${params}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
    if (!response.ok) {
        throw new Error(
            response.status === 422
                ? 'Please choose valid dates and a stay of up to 30 nights.'
                : 'We could not check those dates. Please try again in a moment.',
        );
    }
    const body: unknown = await response.json();
    if (!record(body) || !record(body.stay) || !Array.isArray(body.data))
        throw new Error('We could not read the availability. Please try again.');
    const stay = body.stay;
    if (
        stay.checkIn !== query.checkIn ||
        stay.checkOut !== query.checkOut ||
        stay.guests !== query.guests ||
        stay.rooms !== roomCount ||
        !whole(stay.nights, 1) ||
        stay.nights > 30 ||
        stay.currency !== 'VND' ||
        !body.data.every(availableRoom) ||
        !body.data.every((room: AvailableRoom) => room.nightlyRates.length === stay.nights)
    ) {
        throw new Error('We could not read the availability. Please try again.');
    }
    return { data: body.data, stay: { ...query, nights: stay.nights, currency: 'VND' } };
}
