export type SessionAction = 'login' | 'refresh' | 'logout';
export type SessionPhase = 'changing' | 'active' | 'signed-out' | 'uncertain';
export interface SessionMarker {
    phase: SessionPhase;
    action: SessionAction;
    owner: string;
}
export interface SessionCoordinator {
    owner: string;
    exclusive<T>(task: () => Promise<T>): Promise<T>;
    read(): SessionMarker | null;
    write(phase: SessionPhase, action: SessionAction): void;
    listen(callback: () => void): () => void;
}

const key = 'serein.staff-session.v1';

export function createBrowserCoordinator(): SessionCoordinator {
    const owner = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'unavailable';
    return {
        owner,
        async exclusive(task) {
            if (!navigator.locks || typeof crypto.randomUUID !== 'function')
                throw new Error(
                    'This browser does not support safe staff session coordination. Use a current browser over HTTPS or localhost.',
                );
            return navigator.locks.request('serein.staff-session', { mode: 'exclusive' }, task);
        },
        read() {
            const raw = localStorage.getItem(key);
            if (!raw) return null;
            const value: unknown = JSON.parse(raw);
            if (
                typeof value === 'object' &&
                value !== null &&
                'phase' in value &&
                'action' in value &&
                'owner' in value &&
                typeof value.owner === 'string' &&
                (value.phase === 'changing' ||
                    value.phase === 'active' ||
                    value.phase === 'signed-out' ||
                    value.phase === 'uncertain') &&
                (value.action === 'login' ||
                    value.action === 'refresh' ||
                    value.action === 'logout')
            ) {
                return { phase: value.phase, action: value.action, owner: value.owner };
            }
            throw new Error(
                'Staff session coordination data could not be read. Allow site storage and sign in again.',
            );
        },
        write(phase, action) {
            // Only non-secret coordination flags are persisted. Tokens and staff details stay in memory.
            localStorage.setItem(
                key,
                JSON.stringify({ phase, action, owner, revision: crypto.randomUUID() }),
            );
        },
        listen(callback) {
            const listener = (event: StorageEvent) => {
                if (event.key === key || event.key === null) callback();
            };
            window.addEventListener('storage', listener);
            return () => window.removeEventListener('storage', listener);
        },
    };
}
