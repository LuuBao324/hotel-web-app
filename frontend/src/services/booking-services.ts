import { isBookingStatus, type BookingStatus } from './booking-status.ts';
import { StaffApiError } from './staff-api.ts';
import {
    isServiceDepartment,
    type HotelService,
    type ServiceDepartment,
} from './hotel-services.ts';

export const serviceStatuses = ['REQUESTED', 'SCHEDULED', 'FULFILLED', 'CANCELLED'] as const;
type StandardAction = 'SCHEDULE' | 'FULFILL' | 'CANCEL' | 'POST_CHARGE';
export type ServiceAction =
    | { action: StandardAction }
    | { action: 'REVERSE_CHARGE'; reason: string }
    | { action: 'RESCHEDULE'; serviceDate: string; expectedScheduleVersion: number };
type ServiceStatus = (typeof serviceStatuses)[number];
export type ServiceWorklistFilter = ServiceStatus | 'ALL' | 'OPEN';
export type ServiceDepartmentFilter = ServiceDepartment | 'UNASSIGNED' | '';
export interface ServiceWorklistItem {
    id: string;
    name: string;
    department: ServiceDepartment | null;
    quantity: number;
    status: ServiceStatus;
    booking: { reference: string; checkIn: string; checkOut: string; status: BookingStatus };
}
export const serviceStatusLabel: Record<ServiceStatus, string> = {
    REQUESTED: 'Requested',
    SCHEDULED: 'Scheduled',
    FULFILLED: 'Fulfilled',
    CANCELLED: 'Cancelled',
};
export interface BookingServiceRequest {
    id: string;
    serviceId: number;
    name: string;
    serviceDate: string;
    originalServiceDate?: string | null;
    scheduleVersion?: number;
    unit: HotelService['unit'];
    quantity: number;
    unitPriceVnd: number;
    estimatedTotalVnd: string;
    status: ServiceStatus;
    chargedAt?: string | null;
    reversedAt?: string | null;
    reversalReason?: string | null;
}
export interface ServiceRequestInput {
    requestId: string;
    serviceId: number;
    serviceDate: string;
    quantity: number;
    expectedUnitPriceVnd: number;
    expectedUnit: HotelService['unit'];
}
function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function isRequest(value: unknown): value is BookingServiceRequest {
    return (
        record(value) &&
        typeof value.id === 'string' &&
        typeof value.serviceId === 'number' &&
        typeof value.name === 'string' &&
        date(value.serviceDate) &&
        (value.originalServiceDate === undefined ||
            value.originalServiceDate === null ||
            date(value.originalServiceDate)) &&
        (value.scheduleVersion === undefined ||
            (typeof value.scheduleVersion === 'number' &&
                Number.isInteger(value.scheduleVersion) &&
                value.scheduleVersion > 0)) &&
        (value.unit === 'PER_GUEST' || value.unit === 'PER_STAY') &&
        typeof value.quantity === 'number' &&
        typeof value.unitPriceVnd === 'number' &&
        typeof value.estimatedTotalVnd === 'string' &&
        /^\d+$/.test(value.estimatedTotalVnd) &&
        serviceStatuses.some((status) => status === value.status) &&
        (value.reversedAt === undefined ||
            value.reversedAt === null ||
            (typeof value.reversedAt === 'string' &&
                Number.isFinite(Date.parse(value.reversedAt)))) &&
        (value.reversalReason === undefined ||
            value.reversalReason === null ||
            typeof value.reversalReason === 'string') &&
        (value.chargedAt === undefined ||
            value.chargedAt === null ||
            (typeof value.chargedAt === 'string' && Number.isFinite(Date.parse(value.chargedAt))))
    );
}
async function send(
    token: string,
    path: string,
    signal: AbortSignal,
    body?: object,
): Promise<unknown> {
    const response = await fetch(`/api/v1/staff/bookings${path}`, {
        method: body ? 'POST' : 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        headers: {
            Authorization: `Bearer ${token}`,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload: unknown = await response.json();
    if (!response.ok)
        throw new StaffApiError(
            response.status,
            record(payload) && typeof payload.message === 'string' && response.status < 500
                ? payload.message
                : 'Could not confirm the service request. Check the list before retrying.',
        );
    return record(payload) ? payload.data : undefined;
}
function item(value: unknown) {
    if (!isRequest(value)) throw new StaffApiError(0, 'Could not read the service request.');
    return value;
}
function servicesPath(id: string) {
    return `/${encodeURIComponent(id)}/services`;
}
function date(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(`${value}T00:00:00Z`))
    );
}
function isWorklistItem(value: unknown): value is ServiceWorklistItem {
    return (
        record(value) &&
        typeof value.id === 'string' &&
        typeof value.name === 'string' &&
        typeof value.quantity === 'number' &&
        (value.department === null || isServiceDepartment(value.department)) &&
        serviceStatuses.some((status) => status === value.status) &&
        record(value.booking) &&
        typeof value.booking.reference === 'string' &&
        date(value.booking.checkIn) &&
        date(value.booking.checkOut) &&
        isBookingStatus(value.booking.status)
    );
}
export const bookingServicesApi = {
    async worklist(
        token: string,
        filters: {
            date: string;
            status: ServiceWorklistFilter;
            cursor: string | null;
            department: ServiceDepartmentFilter;
            reference: string;
        },
        signal: AbortSignal,
    ) {
        const { date, status, cursor, department, reference } = filters;
        const params = new URLSearchParams({
            date,
            status,
            ...(cursor ? { cursor } : {}),
            ...(department ? { department } : {}),
            ...(reference ? { reference } : {}),
        });
        const data = await send(token, `/service-worklist?${params}`, signal);
        if (!record(data) || data.date !== date)
            throw new StaffApiError(0, 'Could not read the service worklist.');
        const rows: unknown = data.items;
        if (
            !Array.isArray(rows) ||
            !rows.every(isWorklistItem) ||
            (data.nextCursor !== null && typeof data.nextCursor !== 'string')
        )
            throw new StaffApiError(0, 'Could not read the service worklist.');
        return { items: rows, nextCursor: data.nextCursor };
    },
    async list(token: string, id: string, signal: AbortSignal) {
        const data = await send(token, servicesPath(id), signal);
        if (!Array.isArray(data)) throw new StaffApiError(0, 'Could not read service requests.');
        return data.map(item);
    },
    async create(token: string, id: string, signal: AbortSignal, input: ServiceRequestInput) {
        return item(await send(token, servicesPath(id), signal, input));
    },
    async act(
        token: string,
        id: string,
        signal: AbortSignal,
        request: BookingServiceRequest,
        action: ServiceAction,
    ) {
        return item(
            await send(
                token,
                `${servicesPath(id)}/${encodeURIComponent(request.id)}/actions`,
                signal,
                action,
            ),
        );
    },
};
