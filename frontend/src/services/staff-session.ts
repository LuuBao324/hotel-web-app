import { StaffApiError, type StaffIdentity, type StaffTransport } from './staff-api.ts';
import type { SessionAction, SessionCoordinator, SessionMarker } from './staff-coordination.ts';

export interface StaffSessionState {
    status: 'initial' | 'checking' | 'authenticated' | 'anonymous' | 'uncertain';
    staff: StaffIdentity | null;
    message: string;
    pendingLogout: boolean;
}

export function createStaffSession(
    api: StaffTransport,
    coordinator: SessionCoordinator,
    now = Date.now,
) {
    let accessToken = '';
    let expiresAt = 0;
    let epoch = 0;
    let identityEpoch = 0;
    let initialized = false;
    let refreshFlight: Promise<boolean> | null = null;
    let loginFlight: Promise<boolean> | null = null;
    let logoutFlight: Promise<boolean> | null = null;
    let state: StaffSessionState = {
        status: 'initial',
        staff: null,
        message: '',
        pendingLogout: false,
    };
    const listeners = new Set<() => void>();
    const notify = () => listeners.forEach((listener) => listener());

    function clear(status: StaffSessionState['status'], message = '', pendingLogout = false): void {
        epoch++;
        accessToken = '';
        expiresAt = 0;
        state = { status, staff: null, message, pendingLogout };
        notify();
    }

    async function mutate(
        action: SessionAction,
        credentials?: { email: string; password: string },
    ): Promise<boolean> {
        try {
            return await coordinator.exclusive(async () => {
                let marker: SessionMarker | null;
                try {
                    marker = coordinator.read();
                } catch (failure) {
                    if (action === 'refresh') throw failure;
                    // Explicit login/logout can replace corrupt non-secret flags under the shared lock.
                    marker = null;
                }
                if (action === 'refresh' && marker?.phase === 'signed-out') {
                    initialized = true;
                    clear('anonymous');
                    return false;
                }
                if (
                    action !== 'logout' &&
                    marker?.action === 'logout' &&
                    (marker.phase === 'changing' || marker.phase === 'uncertain')
                ) {
                    initialized = true;
                    clear(
                        'uncertain',
                        'Server sign-out has not been confirmed. Retry signing out before continuing.',
                        true,
                    );
                    return false;
                }
                if (
                    action === 'refresh' &&
                    marker &&
                    (marker.phase === 'changing' || marker.phase === 'uncertain')
                ) {
                    // Owning the Web Lock while the marker is unfinished means a previous request was interrupted.
                    initialized = true;
                    clear(
                        'uncertain',
                        'Your previous session change could not be confirmed. Please sign in again.',
                    );
                    return false;
                }
                clear('checking');
                const currentEpoch = epoch;
                coordinator.write('changing', action);
                try {
                    if (action === 'logout') {
                        await api.logout();
                        coordinator.write('signed-out', action);
                        initialized = true;
                        if (epoch === currentEpoch) clear('anonymous', 'You have signed out.');
                        return true;
                    }
                    const result =
                        action === 'login' && credentials
                            ? await api.login(credentials.email, credentials.password)
                            : await api.refresh();
                    coordinator.write('active', action);
                    initialized = true;
                    if (epoch !== currentEpoch) return false;
                    accessToken = result.accessToken;
                    expiresAt = now() + result.expiresIn * 1000;
                    state = {
                        status: 'authenticated',
                        staff: result.staff,
                        message: '',
                        pendingLogout: false,
                    };
                    notify();
                    return true;
                } catch (failure: unknown) {
                    const rejected =
                        action !== 'logout' &&
                        failure instanceof StaffApiError &&
                        (failure.status === 401 ||
                            (action === 'login' && [422, 429].includes(failure.status)));
                    coordinator.write(rejected ? 'signed-out' : 'uncertain', action);
                    initialized = true;
                    if (epoch === currentEpoch) {
                        const message =
                            failure instanceof Error
                                ? failure.message
                                : 'The session change could not be confirmed.';
                        const firstVisit =
                            action === 'refresh' &&
                            !marker &&
                            failure instanceof StaffApiError &&
                            failure.status === 401;
                        clear(
                            rejected ? 'anonymous' : 'uncertain',
                            firstVisit ? '' : message,
                            action === 'logout',
                        );
                    }
                    return false;
                }
            });
        } catch (failure: unknown) {
            initialized = true;
            clear(
                'uncertain',
                failure instanceof Error
                    ? failure.message
                    : 'Allow site storage to use staff sessions.',
                action === 'logout',
            );
            return false;
        }
    }

    function refresh(): Promise<boolean> {
        if (refreshFlight) return refreshFlight;
        refreshFlight = mutate('refresh').finally(() => {
            refreshFlight = null;
        });
        return refreshFlight;
    }

    async function ensure(): Promise<boolean> {
        if (loginFlight) return loginFlight;
        if (logoutFlight) {
            await logoutFlight;
            return false;
        }
        if (accessToken && expiresAt - now() > 15000) return true;
        if (initialized && state.status !== 'authenticated' && !refreshFlight) return false;
        return refresh();
    }

    function login(email: string, password: string): Promise<boolean> {
        if (loginFlight) return loginFlight;
        identityEpoch++;
        clear('checking');
        loginFlight = mutate('login', { email, password }).finally(() => {
            loginFlight = null;
        });
        return loginFlight;
    }

    function logout(): Promise<boolean> {
        if (logoutFlight) return logoutFlight;
        identityEpoch++;
        // Invalidate in-flight identity reads immediately, before waiting for another tab's lock.
        clear('checking');
        logoutFlight = mutate('logout').finally(() => {
            logoutFlight = null;
        });
        return logoutFlight;
    }

    async function authorized<T>(operation: (token: string) => Promise<T>): Promise<T> {
        const requestedActor = identityEpoch;
        if (!(await ensure()))
            throw new StaffApiError(401, state.message || 'Sign in to continue.');
        if (identityEpoch !== requestedActor)
            throw new StaffApiError(
                409,
                'The staff session changed. Reload the page before making another change.',
            );
        const actorEpoch = identityEpoch;
        for (let attempt = 0; attempt < 2; attempt++) {
            const usedToken = accessToken;
            try {
                const result = await operation(usedToken);
                if (identityEpoch !== actorEpoch)
                    throw new StaffApiError(
                        409,
                        'The staff session changed. Reload the page before making another change.',
                    );
                return result;
            } catch (failure: unknown) {
                if (identityEpoch !== actorEpoch)
                    throw new StaffApiError(
                        409,
                        'The staff session changed. Reload the page before making another change.',
                    );
                if (!(failure instanceof StaffApiError) || failure.status !== 401) throw failure;
                if (attempt === 1) {
                    clear('anonymous', 'Your staff access is unavailable. Please sign in again.');
                    throw failure;
                }
                if (refreshFlight) {
                    if (!(await refreshFlight)) throw new StaffApiError(401, state.message);
                } else if (accessToken !== usedToken && accessToken) continue;
                else {
                    if (accessToken === usedToken) {
                        accessToken = '';
                        expiresAt = 0;
                    }
                    if (!(await refresh())) throw new StaffApiError(401, state.message);
                }
                if (identityEpoch !== actorEpoch)
                    throw new StaffApiError(
                        409,
                        'The staff session changed. Reload the page before making another change.',
                    );
            }
        }
        throw new StaffApiError(401, 'Sign in to continue.');
    }

    async function profile(): Promise<StaffIdentity | null> {
        const actorEpoch = identityEpoch;
        let checkedEpoch = epoch;
        try {
            const staff = await authorized((token) => {
                checkedEpoch = epoch;
                return api.me(token);
            });
            if (identityEpoch !== actorEpoch || epoch !== checkedEpoch || !accessToken) return null;
            state = { ...state, staff };
            notify();
            return staff;
        } catch (failure) {
            if (
                identityEpoch !== actorEpoch ||
                (failure instanceof StaffApiError && failure.status === 401)
            )
                return null;
            throw failure;
        }
    }

    const stopListening = coordinator.listen(() => {
        try {
            // Read the newest marker, not a queued storage event's possibly stale value.
            const marker = coordinator.read();
            if (marker?.owner === coordinator.owner) return;
            if (!marker || marker.phase === 'signed-out' || marker.phase === 'uncertain') {
                identityEpoch++;
                initialized = true;
                clear(
                    marker?.phase === 'uncertain' ? 'uncertain' : 'anonymous',
                    marker?.phase === 'uncertain'
                        ? 'A session change in another tab could not be confirmed. Please sign in again.'
                        : 'You have signed out.',
                    marker?.phase === 'uncertain' && marker.action === 'logout',
                );
            } else if (marker.phase === 'changing' && marker.action !== 'refresh') {
                identityEpoch++;
                initialized = false;
                clear('checking');
            } else if (marker.phase === 'active' && (marker.action === 'login' || !accessToken)) {
                if (marker.action === 'login') identityEpoch++;
                initialized = false;
                clear('initial');
                void ensure();
            }
        } catch {
            initialized = true;
            clear('uncertain', 'Allow site storage and sign in again to restore staff access.');
        }
    });

    return {
        snapshot: (): StaffSessionState => ({
            ...state,
            staff: state.staff ? { ...state.staff } : null,
        }),
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        ensure,
        login,
        logout,
        profile,
        authorized,
        dispose() {
            stopListening();
            listeners.clear();
            clear('anonymous');
        },
    };
}
