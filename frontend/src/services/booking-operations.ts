import { StaffBookingApiError } from './staff-bookings.ts';
import { isBookingStatus } from './booking-status.ts';

export type BookingAction = 'ASSIGN_ROOM' | 'UNASSIGN_ROOM' | 'CHECK_IN' | 'CHECK_OUT' | 'NO_SHOW';
export interface BookingOperation {
    operationId: string;
    expectedVersion: number;
    action: BookingAction;
    physicalRoomId?: number;
    roomPosition?: number;
    reason: string;
}
export interface RoomOption {
    id: number;
    number: string;
    floor: number;
}
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function positive(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function unknownResult(): never {
    throw new StaffBookingApiError(
        0,
        'RESULT_UNKNOWN',
        'The result is unknown. Retry the same operation or reload the booking before another action.',
    );
}
async function request(token: string, path: string, body?: BookingOperation): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1/staff/bookings${path}`, {
            method: body ? 'POST' : 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(20000),
        });
    } catch {
        unknownResult();
    }
    let result: unknown;
    try {
        result = await response.json();
    } catch {
        if (response.status === 401)
            throw new StaffBookingApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
        unknownResult();
    }
    if (!response.ok) {
        if (response.status >= 500) unknownResult();
        const code =
            record(result) && typeof result.code === 'string' ? result.code : 'REQUEST_FAILED';
        const messages: Record<string, string> = {
            BOOKING_CHANGED: 'This booking changed. Reload its details before acting.',
            INVALID_BOOKING_STATE:
                'This action is unavailable for the current booking state. Reload the booking.',
            STAY_DATE_INVALID:
                'Check-in is allowed during the scheduled stay. No-show is allowed after the arrival hotel day ends.',
            ROOM_REQUIRED: 'Assign a physical room before checking in.',
            ROOM_NOT_ELIGIBLE: 'Choose an active physical room of the booked room type.',
            ROOM_CLEANING_REQUIRED:
                'Finish the room’s cleaning task before moving an in-house guest there.',
            ROOM_MOVE_NOT_READY:
                'Choose a room marked Ready in Physical rooms before moving the guest.',
            ROOM_NOT_READY:
                'Set the assigned room to Ready in Physical rooms, then try check-in again.',
            ROOM_UNDER_MAINTENANCE:
                'This physical room is blocked for maintenance during the stay. Choose another room.',
            ROOM_ASSIGNMENT_CONFLICT:
                'The room allocation changed. Reload the booking and room options.',
            ROOM_STILL_OCCUPIED:
                'Another guest has not checked out of this room. Choose another room or complete their checkout.',
            IDEMPOTENCY_CONFLICT:
                'This operation key belongs to a different request. Reload the booking.',
            BOOKING_ALLOCATION_CONFLICT:
                'The nightly allocation needs review. No changes were made.',
            FORBIDDEN: 'Your current staff permissions do not allow this action.',
            VALIDATION_ERROR: 'Choose a valid action and enter a reason from 1 to 300 characters.',
        };
        throw new StaffBookingApiError(
            response.status,
            code,
            response.status === 401
                ? 'Sign in to continue.'
                : (messages[code] ?? 'The request failed. Reload the booking.'),
        );
    }
    return result;
}
export const bookingOperationsApi = {
    async rooms(token: string, id: string, cursor?: number, roomPosition?: number) {
        const query = new URLSearchParams();
        if (cursor !== undefined) query.set('cursor', String(cursor));
        if (roomPosition !== undefined) query.set('roomPosition', String(roomPosition));
        const result = await request(
            token,
            `/${encodeURIComponent(id)}/room-options${query.size ? '?' + query : ''}`,
        );
        if (
            !record(result) ||
            !Array.isArray(result.data) ||
            result.data.length > 30 ||
            !(result.nextCursor === null || positive(result.nextCursor))
        )
            unknownResult();
        const rows: RoomOption[] = [];
        for (const room of result.data) {
            if (
                !record(room) ||
                !positive(room.id) ||
                typeof room.number !== 'string' ||
                !/^[A-Z0-9][A-Z0-9-]{0,11}$/.test(room.number) ||
                typeof room.floor !== 'number' ||
                !Number.isInteger(room.floor) ||
                (cursor !== undefined && room.id <= cursor) ||
                (rows.length > 0 && room.id <= rows[rows.length - 1].id)
            )
                unknownResult();
            rows.push({ id: room.id, number: room.number, floor: room.floor });
        }
        if (
            result.nextCursor !== null &&
            (rows.length !== 30 || result.nextCursor !== rows[rows.length - 1].id)
        )
            unknownResult();
        return { data: rows, nextCursor: result.nextCursor };
    },
    async apply(token: string, id: string, operation: BookingOperation) {
        const result = await request(token, `/${encodeURIComponent(id)}/operations`, operation);
        if (!record(result) || !record(result.data)) unknownResult();
        const receipt = result.data;
        const expectedStatus =
            operation.action === 'CHECK_IN'
                ? 'CHECKED_IN'
                : operation.action === 'CHECK_OUT'
                  ? 'CHECKED_OUT'
                  : operation.action === 'NO_SHOW'
                    ? 'NO_SHOW'
                    : null;
        if (
            (expectedStatus !== null && receipt.status !== expectedStatus) ||
            (expectedStatus === null &&
                receipt.status !== 'CONFIRMED' &&
                receipt.status !== 'CHECKED_IN') ||
            (operation.action === 'ASSIGN_ROOM' &&
                receipt.assignedRoomId !== operation.physicalRoomId) ||
            (operation.action === 'UNASSIGN_ROOM' && receipt.assignedRoomId !== null) ||
            (operation.action === 'CHECK_IN' && receipt.assignedRoomId === null)
        )
            unknownResult();
        if (
            receipt.bookingId !== id ||
            receipt.operationId !== operation.operationId ||
            receipt.roomPosition !== operation.roomPosition ||
            receipt.action !== operation.action ||
            !isBookingStatus(receipt.status) ||
            receipt.version !== operation.expectedVersion + 1 ||
            !(receipt.assignedRoomId === null || positive(receipt.assignedRoomId))
        )
            unknownResult();
        return { bookingId: id, status: receipt.status, version: receipt.version };
    },
};
