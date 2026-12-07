import { StaffApiError } from './staff-api.ts';

export interface StaffRoomInput {
    slug: string;
    name: string;
    description: string;
    pricePerNight: number;
    maxGuests: number;
}
export interface StaffRoomType extends StaffRoomInput {
    id: number;
    isPublished: boolean;
    version: number;
    updatedAt: string;
}
export interface StaffRoomPage {
    data: StaffRoomType[];
    pagination: { nextCursor: number | null };
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function integer(value: unknown, min: number): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
}
function roomType(value: unknown): value is StaffRoomType {
    return (
        record(value) &&
        integer(value.id, 1) &&
        typeof value.slug === 'string' &&
        typeof value.name === 'string' &&
        typeof value.description === 'string' &&
        integer(value.pricePerNight, 0) &&
        integer(value.maxGuests, 1) &&
        typeof value.isPublished === 'boolean' &&
        integer(value.version, 1) &&
        typeof value.updatedAt === 'string' &&
        Number.isFinite(Date.parse(value.updatedAt))
    );
}

export class RoomTypeApiError extends StaffApiError {
    readonly code: string;
    constructor(status: number, code: string, message: string) {
        super(status, message);
        this.code = code;
    }
}

export async function request(
    token: string,
    path: string,
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1/staff/room-types${path}`, {
            method,
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
            signal: signal
                ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
                : AbortSignal.timeout(20000),
        });
    } catch {
        throw new RoomTypeApiError(
            0,
            'RESULT_UNKNOWN',
            method === 'GET'
                ? 'We could not load the catalogue. Please try again.'
                : 'The save result is unknown. Refresh the catalogue and check this room before trying again.',
        );
    }
    let result: unknown;
    try {
        result = await response.json();
    } catch {
        throw new RoomTypeApiError(
            0,
            'RESULT_UNKNOWN',
            'We could not read the result. Refresh the catalogue before making another change.',
        );
    }
    if (!response.ok) {
        const code =
            record(result) && typeof result.code === 'string' ? result.code : 'REQUEST_FAILED';
        const messages: Record<string, string> = {
            INVENTORY_IN_USE:
                'Existing bookings exceed the proposed sellable rooms. No days were changed.',
            PAST_DATE: 'Past hotel nights cannot be edited.',
            SLUG_CONFLICT:
                'This slug is already in use. Choose another slug or check the existing room.',
            ROOM_TYPE_CHANGED:
                'Another administrator changed this room. Reload its latest details before saving.',
            CAPACITY_IN_USE:
                'An active or upcoming confirmed booking needs a higher guest capacity.',
            VALIDATION_ERROR:
                'Check all room fields. Prices must be whole VND and capacity must be 1–20 guests.',
            FORBIDDEN: 'Administrator access is required to manage room types.',
            ROOM_NOT_FOUND: 'This room type could not be found.',
            ORIGIN_REJECTED: 'Open the configured hotel website before saving changes.',
        };
        throw new RoomTypeApiError(
            response.status,
            code,
            messages[code] ??
                (response.status === 401
                    ? 'Sign in to continue.'
                    : 'The request could not be completed. Refresh the catalogue before retrying a change.'),
        );
    }
    return result;
}

function item(result: unknown): StaffRoomType {
    if (!record(result) || !roomType(result.data))
        throw new RoomTypeApiError(
            0,
            'RESULT_UNKNOWN',
            'The saved room could not be read. Refresh the catalogue before making another change.',
        );
    return result.data;
}

export const staffRoomTypesApi = {
    async list(token: string, cursor?: number, signal?: AbortSignal): Promise<StaffRoomPage> {
        const query = new URLSearchParams({
            limit: '20',
            ...(cursor ? { cursor: String(cursor) } : {}),
        });
        const result = await request(token, `?${query}`, 'GET', undefined, signal);
        if (
            !record(result) ||
            !Array.isArray(result.data) ||
            !result.data.every(roomType) ||
            !record(result.pagination) ||
            !(result.pagination.nextCursor === null || integer(result.pagination.nextCursor, 1))
        ) {
            throw new RoomTypeApiError(
                0,
                'INVALID_RESPONSE',
                'We could not read the catalogue. Please try again.',
            );
        }
        return { data: result.data, pagination: { nextCursor: result.pagination.nextCursor } };
    },
    async detail(token: string, id: number) {
        return item(await request(token, `/${id}`));
    },
    async create(token: string, input: StaffRoomInput) {
        return item(await request(token, '', 'POST', input));
    },
    async update(token: string, id: number, input: StaffRoomInput, expectedVersion: number) {
        return item(await request(token, `/${id}`, 'PUT', { ...input, expectedVersion }));
    },
    async publication(token: string, room: StaffRoomType) {
        return item(
            await request(token, `/${room.id}/publication`, 'PATCH', {
                isPublished: !room.isPublished,
                expectedVersion: room.version,
            }),
        );
    },
};
