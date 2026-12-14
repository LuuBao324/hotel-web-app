export interface VerificationLink {
    token: string | null;
    invalid: boolean;
}

export function parseVerificationFragment(hash: string): VerificationLink {
    if (!hash) return { token: null, invalid: false };
    if (hash.length > 200) return { token: null, invalid: true };
    const values = new URLSearchParams(hash.slice(1));
    const token = values.get('verification');
    if (Array.from(values.keys()).length !== 1 || !token || !/^bv1_[A-Za-z0-9_-]{43}$/.test(token))
        return { token: null, invalid: true };
    return { token, invalid: false };
}

// Imported before the router: credentials must never enter its initial history state.
let pending: VerificationLink = { token: null, invalid: false };
const listeners = new Set<() => void>();
export function onVerificationLink(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
export function captureVerificationLocation(
    location: Pick<Location, 'pathname' | 'hash' | 'search'>,
    history: Pick<History, 'state' | 'replaceState'>,
): void {
    if (!/^\/manage-booking\/?$/.test(location.pathname)) return;
    if (location.hash === '#main-content' && !location.search) return;
    if (!location.hash && !location.search) return;
    const link = parseVerificationFragment(location.hash);
    try {
        const stored: unknown = history.state;
        let clean: unknown = stored;
        if (typeof stored === 'object' && stored !== null && !Array.isArray(stored)) {
            const values: Record<string, unknown> = { ...stored };
            for (const key of ['back', 'current', 'forward']) {
                if (typeof values[key] === 'string' && values[key].startsWith('/manage-booking'))
                    values[key] = '/manage-booking';
            }
            values.current = location.pathname;
            clean = values;
        }
        history.replaceState(clean, '', location.pathname);
        pending = location.search ? { token: null, invalid: true } : link;
    } catch {
        // Do not permit exchange if credentials could not be removed from the address/history.
        pending = { token: null, invalid: true };
    }
    for (const listener of listeners) listener();
}
export function takeVerificationLink(): VerificationLink {
    const result = pending;
    pending = { token: null, invalid: false };
    return result;
}
export function hasVerificationLink(): boolean {
    return Boolean(pending.token || pending.invalid);
}
if (typeof window !== 'undefined') captureVerificationLocation(window.location, window.history);
