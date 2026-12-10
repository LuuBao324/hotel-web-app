import { StaffApiError } from './staff-api.ts';

export interface PhysicalRoomInput {
    number: string;
    floor: number;
    roomTypeId: number;
    isActive: boolean;
}
export interface PhysicalRoom extends PhysicalRoomInput {
    id: number;
    version: number;
    updatedAt: string;
    roomType: { id: number; name: string };
}
export type RoomState = 'ALL' | 'ACTIVE' | 'INACTIVE';
export class PhysicalRoomError extends StaffApiError {
    readonly code: string;
    constructor(status: number, code: string, message: string) {
        super(status, message);
        this.code = code;
    }
}
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function positive(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function isRoom(value: unknown): value is PhysicalRoom {
    return (
        record(value) &&
        positive(value.id) &&
        positive(value.version) &&
        typeof value.number === 'string' &&
        /^[A-Z0-9][A-Z0-9-]{0,11}$/.test(value.number) &&
        typeof value.floor === 'number' &&
        Number.isInteger(value.floor) &&
        value.floor >= -5 &&
        value.floor <= 200 &&
        positive(value.roomTypeId) &&
        typeof value.isActive === 'boolean' &&
        typeof value.updatedAt === 'string' &&
        Number.isFinite(Date.parse(value.updatedAt)) &&
        record(value.roomType) &&
        value.roomType.id === value.roomTypeId &&
        typeof value.roomType.name === 'string'
    );
}
function unknownResult(): never {
    throw new PhysicalRoomError(
        0,
        'RESULT_UNKNOWN',
        'The result could not be confirmed. Refresh the room directory before trying another change.',
    );
}
async function request(
    token: string,
    path: string,
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1/staff/physical-rooms${path}`, {
            method,
            cache: 'no-store',
            credentials: 'same-origin',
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
        unknownResult();
    }
    let result: unknown;
    try {
        result = await response.json();
    } catch {
        if (response.status === 401)
            throw new PhysicalRoomError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
        unknownResult();
    }
    if (!response.ok) {
        if (response.status >= 500) unknownResult();
        const code =
            record(result) && typeof result.code === 'string' ? result.code : 'REQUEST_FAILED';
        const messages: Record<string, string> = {
            ROOM_IN_USE:
                'Move or remove active booking assignments before inactivating this room or changing its type.',
            ROOM_NUMBER_CONFLICT:
                'This room number is already used, including inactive rooms. Refresh the directory to check it.',
            PHYSICAL_ROOM_CHANGED:
                'Another administrator changed this room. Reload its latest details before saving.',
            PHYSICAL_ROOM_NOT_FOUND: 'This room could not be found. Refresh the directory.',
            ROOM_TYPE_NOT_FOUND:
                'Choose an existing room type. Refresh the room-type options if needed.',
            VALIDATION_ERROR:
                'Use a room number of 1–12 letters, digits or hyphens, a floor from -5 to 200, and an existing room type.',
            FORBIDDEN: 'Your current staff permissions do not allow this action.',
            ORIGIN_REJECTED: 'Open the configured hotel website before saving changes.',
        };
        throw new PhysicalRoomError(
            response.status,
            code,
            response.status === 401
                ? 'Sign in to continue.'
                : (messages[code] ??
                      'The request failed. Refresh the directory before retrying a change.'),
        );
    }
    return result;
}
function item(result: unknown): PhysicalRoom {
    if (!record(result) || !isRoom(result.data)) unknownResult();
    return result.data;
}
export const physicalRoomsApi = {
    async list(token: string, state: RoomState, cursor?: number, signal?: AbortSignal) {
        const query = new URLSearchParams({
            state,
            limit: '30',
            ...(cursor ? { cursor: String(cursor) } : {}),
        });
        const result = await request(token, `?${query}`, 'GET', undefined, signal);
        if (
            !record(result) ||
            !Array.isArray(result.data) ||
            result.data.length > 30 ||
            !result.data.every(isRoom) ||
            !record(result.pagination) ||
            !(result.pagination.nextCursor === null || positive(result.pagination.nextCursor))
        )
            unknownResult();
        const rows: PhysicalRoom[] = result.data;
        if (
            rows.some(
                (room, index) =>
                    (cursor !== undefined && room.id >= cursor) ||
                    (index > 0 && room.id >= rows[index - 1].id) ||
                    (state !== 'ALL' && room.isActive !== (state === 'ACTIVE')),
            ) ||
            (result.pagination.nextCursor !== null &&
                (rows.length !== 30 || rows[rows.length - 1].id !== result.pagination.nextCursor))
        )
            unknownResult();
        return { data: rows, nextCursor: result.pagination.nextCursor };
    },
    async detail(token: string, id: number) {
        const room = item(await request(token, `/${id}`));
        if (room.id !== id) unknownResult();
        return room;
    },
    async create(token: string, input: PhysicalRoomInput) {
        const room = item(await request(token, '', 'POST', input));
        if (
            room.version !== 1 ||
            room.number !== input.number.trim().toUpperCase() ||
            room.floor !== input.floor ||
            room.roomTypeId !== input.roomTypeId ||
            room.isActive !== input.isActive
        )
            unknownResult();
        return room;
    },
    async update(token: string, id: number, input: PhysicalRoomInput, expectedVersion: number) {
        const room = item(await request(token, `/${id}`, 'PUT', { ...input, expectedVersion }));
        if (
            room.id !== id ||
            room.version !== expectedVersion + 1 ||
            room.number !== input.number.trim().toUpperCase() ||
            room.floor !== input.floor ||
            room.roomTypeId !== input.roomTypeId ||
            room.isActive !== input.isActive
        )
            unknownResult();
        return room;
    },
};
