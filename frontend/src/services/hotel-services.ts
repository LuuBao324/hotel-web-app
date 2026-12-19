import { StaffApiError } from './staff-api.ts';

export const serviceDepartmentLabels = {
    FRONT_DESK: 'Front desk',
    FOOD_AND_BEVERAGE: 'Food & beverage',
    HOUSEKEEPING: 'Housekeeping',
    TRANSPORT: 'Transport',
    WELLNESS: 'Wellness',
} as const;
export type ServiceDepartment = keyof typeof serviceDepartmentLabels;

export function isServiceDepartment(value: unknown): value is ServiceDepartment {
    return typeof value === 'string' && Object.hasOwn(serviceDepartmentLabels, value);
}

export interface HotelServiceDraft {
    name: string;
    description: string;
    priceVnd: number;
    advanceNoticeDays: number;
    unit: 'PER_GUEST' | 'PER_STAY';
    dailyCapacity?: number | null;
    department?: ServiceDepartment | null;
}
export interface HotelService extends Omit<HotelServiceDraft, 'dailyCapacity' | 'department'> {
    id: number;
}
export interface StaffHotelService extends HotelService {
    dailyCapacity: number | null;
    department: ServiceDepartment | null;
    version: number;
    isPublished: boolean;
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function integer(value: unknown, min: number): value is number {
    return (
        typeof value === 'number' && Number.isInteger(value) && value >= min && value <= 2147483647
    );
}
function isService(value: unknown): value is HotelService {
    return (
        record(value) &&
        integer(value.id, 1) &&
        typeof value.name === 'string' &&
        typeof value.description === 'string' &&
        integer(value.priceVnd, 0) &&
        integer(value.advanceNoticeDays, 0) &&
        value.advanceNoticeDays <= 365 &&
        (value.unit === 'PER_GUEST' || value.unit === 'PER_STAY')
    );
}
function isStaffService(value: unknown): value is StaffHotelService {
    return (
        isService(value) &&
        record(value) &&
        integer(value.version, 1) &&
        (value.department === null || isServiceDepartment(value.department)) &&
        (value.dailyCapacity === null ||
            (integer(value.dailyCapacity, 1) && value.dailyCapacity <= 10000)) &&
        typeof value.isPublished === 'boolean'
    );
}
function unreadable(): never {
    throw new StaffApiError(0, 'The hotel services response could not be read.');
}
async function request(
    path: string,
    options: { token?: string; method?: string; body?: object; signal?: AbortSignal },
) {
    const timeout = AbortSignal.timeout(20000);
    const response = await fetch(`/api/v1/${options.token ? 'staff/' : ''}hotel-services${path}`, {
        method: options.method ?? 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
        headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
    if (!response.ok) {
        const messages: Record<number, string> = {
            401: 'Sign in again to manage hotel services.',
            403: 'Administrator access is required.',
            404: 'The service is no longer available. Refresh the catalogue.',
            409: 'Another update changed this service. Refresh the catalogue before saving.',
            422: 'Check the service details, whole VND price, advance notice and daily capacity.',
        };
        throw new StaffApiError(
            response.status,
            messages[response.status] ?? 'Could not complete the service request.',
        );
    }
    const result: unknown = await response.json();
    if (!record(result)) unreadable();
    return result;
}
async function page<T>(
    guard: (value: unknown) => value is T,
    cursor: number | null,
    signal: AbortSignal,
    token?: string,
) {
    const result = await request(cursor === null ? '' : `?cursor=${cursor}`, { token, signal });
    if (
        !Array.isArray(result.data) ||
        !result.data.every(guard) ||
        !record(result.pagination) ||
        !(result.pagination.nextCursor === null || integer(result.pagination.nextCursor, 1))
    )
        unreadable();
    return { data: result.data, nextCursor: result.pagination.nextCursor };
}
export const hotelServicesApi = {
    listPublic(cursor: number | null, signal: AbortSignal) {
        return page(isService, cursor, signal);
    },
    listStaff(token: string, cursor: number | null, signal: AbortSignal) {
        return page(isStaffService, cursor, signal, token);
    },
    async save(
        token: string,
        signal: AbortSignal,
        input: HotelServiceDraft,
        service?: StaffHotelService,
    ) {
        const result = await request(service ? `/${service.id}` : '', {
            token,
            signal,
            method: service ? 'PUT' : 'POST',
            body: service ? { ...input, expectedVersion: service.version } : input,
        });
        if (!isStaffService(result.data)) unreadable();
        return result.data;
    },
    async publish(
        token: string,
        signal: AbortSignal,
        service: StaffHotelService,
        isPublished: boolean,
    ) {
        const result = await request(`/${service.id}/publication`, {
            token,
            signal,
            method: 'PATCH',
            body: { expectedVersion: service.version, isPublished },
        });
        if (!isStaffService(result.data)) unreadable();
        return result.data;
    },
};
