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
            422: 'Please check your email and password.',
            429: 'Too many attempts. Wait 15 minutes before trying again.',
        };
        throw new StaffApiError(
            response.status,
            messages[response.status] ??
                'The staff service is unavailable. Please try again later.',
        );
    }
    if (response.status === 204) return null;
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
