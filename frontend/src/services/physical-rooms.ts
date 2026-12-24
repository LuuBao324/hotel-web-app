import { StaffApiError } from './staff-api.ts';

export interface PhysicalRoomInput {
    number: string;
    floor: number;
    roomTypeId: number;
    isActive: boolean;
}
export const housekeepingLabels = {
    UNKNOWN: 'Not checked',
    DIRTY: 'Dirty',
    CLEANING: 'Cleaning',
    READY: 'Ready',
} as const;
export type HousekeepingStatus = keyof typeof housekeepingLabels;
export type HousekeepingUpdate = Exclude<HousekeepingStatus, 'UNKNOWN'>;

export interface PhysicalRoom extends PhysicalRoomInput {
    housekeepingStatus: HousekeepingStatus;
    cleaningTasks: { id: string; claimedById: string | null; source: 'CHECKOUT' | 'ROOM_MOVE' }[];
    id: number;
    version: number;
    updatedAt: string;
    roomType: { id: number; name: string };
}
export type RoomState = 'ALL' | 'ACTIVE' | 'INACTIVE' | 'CLEANING';
export type CleaningTaskAction = 'CLAIM' | 'COMPLETE';
interface MaintenanceConflict {
    reference: string;
    checkIn: string;
    checkOut: string;
    roomPosition: string;
}

export class PhysicalRoomError extends StaffApiError {
    readonly code: string;
    readonly booking?: MaintenanceConflict;
    constructor(status: number, code: string, message: string, booking?: MaintenanceConflict) {
        super(status, message);
        this.code = code;
        this.booking = booking;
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
        typeof value.housekeepingStatus === 'string' &&
        Object.hasOwn(housekeepingLabels, value.housekeepingStatus) &&
        Array.isArray(value.cleaningTasks) &&
        value.cleaningTasks.length <= 1 &&
        value.cleaningTasks.every(
            (task: unknown) =>
                record(task) &&
                typeof task.id === 'string' &&
                (task.source === 'CHECKOUT' || task.source === 'ROOM_MOVE') &&
                (task.claimedById === null || typeof task.claimedById === 'string'),
        ) &&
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
            PHYSICAL_ROOM_CHANGED: 'This room changed. Refresh the directory before saving.',
            CLEANING_TASK_NOT_FOUND: 'Refresh the directory to see the current cleaning task.',
            CLEANING_TASK_CLAIMED: 'Another staff member claimed this task. Refresh the directory.',
            CLEANING_TASK_CLOSED: 'This task has been completed. Refresh the directory.',
            CLEANING_TASK_UNCLAIMED: 'Claim the cleaning task before completing it.',
            CLEANING_TASK_ASSIGNEE_REQUIRED:
                'The assigned staff member or an administrator can complete this task.',
            CLEANING_TASK_OPEN: 'Finish the open cleaning task before changing this room.',
            ROOM_INACTIVE: 'This action is only available for active rooms.',
            MAINTENANCE_INVENTORY_CONFLICT:
                'This block would leave too few rooms for existing bookings or payment holds. Review the sales calendar.',
            ROOM_HAS_MAINTENANCE:
                'Cancel the current or upcoming maintenance before changing this room type.',
            MAINTENANCE_OVERLAP: 'This room already has maintenance during those dates.',
            MAINTENANCE_START_PASSED: 'Choose today or a future start date.',
            MAINTENANCE_NOT_FOUND:
                'This maintenance block could not be found. Refresh the timeline.',
            MAINTENANCE_BOOKING_CONFLICT:
                'Move or unassign the reserved room before scheduling maintenance.',
            PHYSICAL_ROOM_NOT_FOUND: 'This room could not be found. Refresh the directory.',
            ROOM_TYPE_NOT_FOUND:
                'Choose an existing room type. Refresh the room-type options if needed.',
            VALIDATION_ERROR: path.includes('/maintenance')
                ? 'Choose a valid start and reopening date and enter a reason of up to 200 characters.'
                : 'Use a room number of 1–12 letters, digits or hyphens, a floor from -5 to 200, and an existing room type.',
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
            code === 'MAINTENANCE_BOOKING_CONFLICT' && record(result)
                ? parseMaintenanceConflict(result.fieldErrors)
                : undefined,
        );
    }
    return result;
}
function item(result: unknown): PhysicalRoom {
    if (!record(result) || !isRoom(result.data)) unknownResult();
    return result.data;
}
function parseMaintenanceConflict(fields: unknown): MaintenanceConflict | undefined {
    if (!record(fields)) return;
    const first = (key: string): unknown =>
        Array.isArray(fields[key]) ? fields[key][0] : undefined;
    const reference = first('reference');
    const checkIn = first('checkIn');
    const checkOut = first('checkOut');
    const roomPosition = first('roomPosition');
    if (
        typeof reference === 'string' &&
        /^H-[A-Z0-9]+$/.test(reference) &&
        isTimelineDate(checkIn) &&
        isTimelineDate(checkOut) &&
        checkIn < checkOut &&
        typeof roomPosition === 'string' &&
        /^[1-4]$/.test(roomPosition)
    ) {
        return { reference, checkIn, checkOut, roomPosition };
    }
}

export interface MaintenanceInput {
    startDate: string;
    endDate: string;
    reason: string;
}

interface MaintenanceBlock extends MaintenanceInput {
    id: string;
}

function isMaintenanceBlock(value: unknown): value is MaintenanceBlock {
    return (
        record(value) &&
        typeof value.id === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.id) &&
        isTimelineDate(value.startDate) &&
        isTimelineDate(value.endDate) &&
        value.startDate < value.endDate &&
        typeof value.reason === 'string'
    );
}

interface TimelineAssignment {
    date: string;
    reference: string;
    checkIn: string;
    checkOut: string;
}
interface TimelineRoom {
    id: number;
    number: string;
    floor: number;
    isActive: boolean;
    roomType: { name: string };
    assignments: TimelineAssignment[];
    maintenance: MaintenanceBlock[];
}

function isTimelineDate(value: unknown): value is string {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isTimelineRoom(value: unknown): value is TimelineRoom {
    return (
        record(value) &&
        positive(value.id) &&
        typeof value.number === 'string' &&
        Number.isInteger(value.floor) &&
        typeof value.isActive === 'boolean' &&
        record(value.roomType) &&
        typeof value.roomType.name === 'string' &&
        Array.isArray(value.maintenance) &&
        value.maintenance.every(isMaintenanceBlock) &&
        Array.isArray(value.assignments) &&
        value.assignments.every(
            (assignment: unknown) =>
                record(assignment) &&
                isTimelineDate(assignment.date) &&
                isTimelineDate(assignment.checkIn) &&
                isTimelineDate(assignment.checkOut) &&
                typeof assignment.reference === 'string',
        )
    );
}

export const physicalRoomsApi = {
    async timeline(token: string, start: string, cursor: number | null, signal: AbortSignal) {
        const query = new URLSearchParams({
            ...(start ? { start } : {}),
            ...(cursor ? { cursor: String(cursor) } : {}),
        });
        const result = await request(token, `/timeline?${query}`, 'GET', undefined, signal);
        const dates: unknown = record(result) ? result.dates : null;
        const data: unknown = record(result) ? result.data : null;
        if (
            !record(result) ||
            !Array.isArray(dates) ||
            dates.length !== 7 ||
            !dates.every(isTimelineDate) ||
            !Array.isArray(data) ||
            !data.every(isTimelineRoom) ||
            !record(result.pagination) ||
            !(result.pagination.nextCursor === null || positive(result.pagination.nextCursor))
        )
            throw new StaffApiError(0, 'The room timeline response could not be read.');
        return { dates, data, nextCursor: result.pagination.nextCursor };
    },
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
                    (state === 'CLEANING'
                        ? room.cleaningTasks.length !== 1
                        : state !== 'ALL' && room.isActive !== (state === 'ACTIVE')),
            ) ||
            (result.pagination.nextCursor !== null &&
                (rows.length !== 30 || rows[rows.length - 1].id !== result.pagination.nextCursor))
        )
            unknownResult();
        return { data: rows, nextCursor: result.pagination.nextCursor };
    },
    async scheduleMaintenance(
        token: string,
        id: number,
        input: MaintenanceInput,
        signal: AbortSignal,
    ) {
        const result = await request(token, `/${id}/maintenance`, 'POST', input, signal);
        if (
            !record(result) ||
            !isMaintenanceBlock(result.data) ||
            result.data.startDate !== input.startDate ||
            result.data.endDate !== input.endDate ||
            result.data.reason !== input.reason.trim()
        )
            unknownResult();
        return result.data;
    },
    async cancelMaintenance(token: string, id: number, blockId: string, signal: AbortSignal) {
        const result = await request(
            token,
            `/${id}/maintenance/${blockId}/cancel`,
            'POST',
            {},
            signal,
        );
        if (!record(result) || !record(result.data) || result.data.id !== blockId) unknownResult();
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
    async applyCleaningTask(token: string, id: number, taskId: string, action: CleaningTaskAction) {
        const saved = item(
            await request(token, `/${id}/cleaning-tasks/${taskId}/actions`, 'POST', { action }),
        );
        if (saved.id !== id) unknownResult();
        return saved;
    },
    async updateHousekeeping(
        token: string,
        id: number,
        status: HousekeepingUpdate,
        expectedVersion: number,
    ) {
        const room = item(
            await request(token, `/${id}/housekeeping`, 'PATCH', { status, expectedVersion }),
        );
        if (
            room.id !== id ||
            room.housekeepingStatus !== status ||
            room.version !== expectedVersion + 1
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
