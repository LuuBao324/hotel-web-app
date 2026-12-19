import { StaffApiError } from './staff-api.ts';
import type { HotelService } from './hotel-services.ts';

export const serviceStatuses = ['REQUESTED', 'SCHEDULED', 'FULFILLED', 'CANCELLED'] as const;
type StandardAction = 'SCHEDULE' | 'FULFILL' | 'CANCEL' | 'POST_CHARGE';
export type ServiceAction =
    { action: StandardAction } | { action: 'REVERSE_CHARGE'; reason: string };
type ServiceStatus = (typeof serviceStatuses)[number];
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
        typeof value.serviceDate === 'string' &&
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
    id: string,
    signal: AbortSignal,
    suffix = '',
    body?: object,
): Promise<unknown> {
    const response = await fetch(
        `/api/v1/staff/bookings/${encodeURIComponent(id)}/services${suffix}`,
        {
            method: body ? 'POST' : 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
        },
    );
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
export const bookingServicesApi = {
    async list(token: string, id: string, signal: AbortSignal) {
        const data = await send(token, id, signal);
        if (!Array.isArray(data)) throw new StaffApiError(0, 'Could not read service requests.');
        return data.map(item);
    },
    async create(token: string, id: string, signal: AbortSignal, input: ServiceRequestInput) {
        return item(await send(token, id, signal, '', input));
    },
    async act(
        token: string,
        id: string,
        signal: AbortSignal,
        request: BookingServiceRequest,
        action: ServiceAction,
    ) {
        return item(
            await send(token, id, signal, `/${encodeURIComponent(request.id)}/actions`, action),
        );
    },
};
