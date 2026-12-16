export interface StaffIdentity {
    id: string;
    normalizedEmail: string;
    role: 'ADMIN' | 'RECEPTIONIST';
}

export interface StaffSessionResponse {
    accessToken: string;
    expiresIn: number;
    staff: StaffIdentity;
}

export interface StaffTransport {
    login(email: string, password: string): Promise<StaffSessionResponse>;
    refresh(): Promise<StaffSessionResponse>;
    logout(): Promise<void>;
    me(accessToken: string): Promise<StaffIdentity>;
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function staffIdentity(value: unknown): value is StaffIdentity {
    return (
        record(value) &&
        typeof value.id === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.id) &&
        typeof value.normalizedEmail === 'string' &&
        (value.role === 'ADMIN' || value.role === 'RECEPTIONIST')
    );
}

export class StaffApiError extends Error {
    readonly status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

async function request(
    path: string,
    method: 'GET' | 'POST',
    body?: unknown,
    accessToken?: string,
): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1/staff/auth/${path}`, {
            method,
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
                ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
                ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
            },
            ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
            signal: AbortSignal.timeout(20000),
        });
    } catch {
        throw new StaffApiError(0, 'We could not reach the staff service. Please try again.');
    }
    if (!response.ok) {
        const messages: Record<number, string> = {
            401:
                path === 'login'
                    ? 'The email or password is incorrect, or this account is unavailable.'
                    : 'Your session has ended. Please sign in again.',
            403: 'This request is not allowed. Open the configured hotel website to sign in.',
            422:
                path === 'change-password'
                    ? 'Check your current password and choose a different password of 12 to 128 characters.'
                    : 'Please check your email and password.',
            409: 'Your password may have changed. Sign in again before retrying.',
            429: 'Too many attempts. Wait 15 minutes before trying again.',
            503: 'Staff recovery email is currently unavailable.',
        };
        throw new StaffApiError(
            response.status,
            (path === 'password-resets' && response.status === 422
                ? 'Check the recovery code and choose a different password of 12 to 128 characters.'
                : path === 'password-recovery-codes' && response.status === 404
                  ? 'No active staff account matches that email.'
                  : path === 'password-recovery-codes' && response.status === 422
                    ? 'Check the staff email and your current password. Use Change password for your own account.'
                    : messages[response.status]) ??
                'The staff service is unavailable. Please try again later.',
        );
    }
    if (response.status === 204) return null;
    if (response.status === 202) return 'accepted';
    try {
        const body: unknown = await response.json();
        if (record(body) && 'data' in body) return body.data;
    } catch {
        // A successful HTTP status with unreadable data must not establish a session.
    }
    throw new StaffApiError(
        0,
        'The staff service returned an unreadable response. Please sign in again.',
    );
}

function session(value: unknown): StaffSessionResponse {
    if (
        !record(value) ||
        value.tokenType !== 'Bearer' ||
        typeof value.accessToken !== 'string' ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value.accessToken) ||
        typeof value.expiresIn !== 'number' ||
        !Number.isInteger(value.expiresIn) ||
        value.expiresIn < 1 ||
        value.expiresIn > 300 ||
        !staffIdentity(value.staff)
    ) {
        throw new StaffApiError(
            0,
            'The staff service returned an unreadable session. Please sign in again.',
        );
    }
    return { accessToken: value.accessToken, expiresIn: value.expiresIn, staff: value.staff };
}

export const staffApi: StaffTransport = {
    async login(email, password) {
        return session(await request('login', 'POST', { email, password }));
    },
    async refresh() {
        return session(await request('refresh', 'POST'));
    },
    async logout() {
        await request('logout', 'POST');
    },
    async me(accessToken) {
        const result = await request('me', 'GET', undefined, accessToken);
        if (!staffIdentity(result))
            throw new StaffApiError(0, 'We could not read your staff identity.');
        return result;
    },
};

export interface EmployeeFilters {
    role: StaffIdentity['role'] | '';
    status: 'ACTIVE' | 'DISABLED' | '';
}
export interface Employee extends StaffIdentity {
    isActive: boolean;
}
function isEmployee(value: unknown): value is Employee {
    return staffIdentity(value) && record(value) && typeof value.isActive === 'boolean';
}

export async function listStaffEmployees(
    token: string,
    filters: EmployeeFilters,
    cursor: string | null,
    signal: AbortSignal,
) {
    const query = new URLSearchParams({
        ...(filters.role ? { role: filters.role } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(cursor ? { cursor } : {}),
    });
    const response = await fetch(`/api/v1/staff/employees?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    });
    if (!response.ok)
        throw new StaffApiError(
            response.status,
            response.status === 403
                ? 'Only administrators can view employees.'
                : 'Could not load employees.',
        );
    const result: unknown = await response.json();
    if (
        !record(result) ||
        !Array.isArray(result.data) ||
        result.data.length > 25 ||
        !result.data.every(isEmployee) ||
        !record(result.pagination) ||
        !(
            result.pagination.nextCursor === null ||
            (typeof result.pagination.nextCursor === 'string' &&
                /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(result.pagination.nextCursor))
        )
    )
        throw new StaffApiError(0, 'The employee directory response could not be read.');
    return { data: result.data, nextCursor: result.pagination.nextCursor };
}

export async function issueStaffRecovery(token: string, email: string, currentPassword: string) {
    const data = await request(
        'password-recovery-codes',
        'POST',
        { email, currentPassword },
        token,
    );
    if (
        !record(data) ||
        typeof data.code !== 'string' ||
        !/^sr1_[A-Za-z0-9_-]{43}$/.test(data.code)
    )
        throw new StaffApiError(0, 'Could not read the recovery code. Generate a new code.');
    return data.code;
}

export async function redeemStaffRecovery(code: string, newPassword: string) {
    await request('password-resets', 'POST', { code, newPassword });
}

export async function requestStaffEmailReset(email: string) {
    await request('password-reset-requests', 'POST', { email });
}

export async function resetStaffPasswordByEmail(email: string, code: string, newPassword: string) {
    await request('password-resets', 'POST', { email, code, newPassword });
}

export async function requestStaffRecoveryEmailVerification(token: string): Promise<boolean> {
    return (await request('recovery-email/requests', 'POST', {}, token)) === 'accepted';
}

export async function verifyStaffRecoveryEmail(token: string, code: string) {
    await request('recovery-email/verification', 'POST', { code }, token);
}

export async function changeStaffPassword(
    accessToken: string,
    currentPassword: string,
    newPassword: string,
) {
    await request('change-password', 'POST', { currentPassword, newPassword }, accessToken);
}
