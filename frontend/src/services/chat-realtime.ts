import { io } from 'socket.io-client';

export type ChatConnection = 'connecting' | 'connected' | 'fallback' | 'denied' | 'throttled';
export function chatConnectionLabel(connection: ChatConnection): string {
    switch (connection) {
        case 'connected':
            return 'Live chat connected';
        case 'connecting':
            return 'Connecting live chat…';
        case 'denied':
            return 'Live chat access rejected · retrying';
        case 'throttled':
            return 'Live chat rate limited · retrying';
        case 'fallback':
            return 'Live chat disconnected · checking messages every 8 seconds';
    }
}
export interface TypingNotice {
    conversationId: string;
    sender: 'GUEST' | 'STAFF';
    typing: boolean;
}
export type ChatCredentials =
    { kind: 'GUEST'; conversationId: string; token: string } | { kind: 'STAFF'; token: string };

export function validConversationNotice(value: unknown): value is { conversationId: string } {
    return (
        typeof value === 'object' &&
        value !== null &&
        'conversationId' in value &&
        typeof value.conversationId === 'string' &&
        /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value.conversationId)
    );
}
export function validTypingNotice(value: unknown): value is TypingNotice {
    return (
        validConversationNotice(value) &&
        'sender' in value &&
        (value.sender === 'GUEST' || value.sender === 'STAFF') &&
        'typing' in value &&
        typeof value.typing === 'boolean'
    );
}

export function createChatRealtime(
    credentials: () => Promise<ChatCredentials>,
    changed: (conversationId?: string) => void,
    status: (value: ChatConnection) => void,
    makeSocket: typeof io = io,
    typingChanged: (notice: TypingNotice) => void = () => {},
) {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const incoming = new Map<
        string,
        { notice: TypingNotice; timer: ReturnType<typeof setTimeout> }
    >();
    function clearIncoming() {
        for (const { notice, timer } of incoming.values()) {
            clearTimeout(timer);
            typingChanged({ ...notice, typing: false });
        }
        incoming.clear();
    }
    const socket = makeSocket({
        autoConnect: false,
        forceNew: true,
        transports: ['polling', 'websocket'],
        tryAllTransports: true,
        auth(done) {
            void credentials()
                .then((value) => {
                    if (!stopped) done(value);
                })
                .catch(() => {
                    if (!stopped) {
                        status('fallback');
                        socket.disconnect();
                    }
                });
        },
    });
    function reconnect(delay: number) {
        if (stopped || retry) return;
        retry = setTimeout(() => {
            retry = undefined;
            if (!stopped) {
                status('connecting');
                socket.connect();
            }
        }, delay);
    }
    socket.on('chat:ready', () => {
        if (stopped) return;
        status('connected');
        changed(); // Reconcile after joining, including messages missed offline.
    });
    socket.on('conversation:updated', (value: unknown) => {
        if (!stopped && validConversationNotice(value)) changed(value.conversationId);
    });
    socket.on('inbox:updated', () => {
        if (!stopped) changed();
    });
    socket.on('conversation:typing', (value: unknown) => {
        if (stopped || !validTypingNotice(value)) return;
        const key = `${value.conversationId}:${value.sender}`;
        clearTimeout(incoming.get(key)?.timer);
        incoming.delete(key);
        if (value.typing) {
            const timer = setTimeout(() => {
                incoming.delete(key);
                typingChanged({ ...value, typing: false });
            }, 4500);
            incoming.set(key, { notice: value, timer });
        }
        typingChanged(value);
    });
    socket.on('disconnect', (reason) => {
        if (stopped) return;
        clearIncoming();
        status('fallback');
        if (reason === 'io server disconnect') reconnect(1000);
    });
    socket.on('connect_error', (error) => {
        if (stopped) return;
        status(
            error.message === 'CHAT_ACCESS_DENIED'
                ? 'denied'
                : error.message === 'CHAT_RATE_LIMITED'
                  ? 'throttled'
                  : 'fallback',
        );
        if (!socket.active) reconnect(30000);
    });
    status('connecting');
    socket.connect();
    return {
        typing(conversationId: string, typing: boolean) {
            if (!stopped && socket.connected)
                socket.volatile.emit('typing:update', { conversationId, typing });
        },
        stop() {
            stopped = true;
            clearIncoming();
            clearTimeout(retry);
            socket.removeAllListeners();
            socket.disconnect();
            socket.auth = {};
        },
    };
}

export function createTypingPulse(publish: (typing: boolean) => void) {
    let active = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function heartbeat() {
        publish(true);
        timer = setTimeout(heartbeat, 1500);
    }
    function stop() {
        clearTimeout(timer);
        if (active) publish(false);
        active = false;
    }
    return {
        input(hasContent: boolean) {
            if (!hasContent) {
                stop();
                return;
            }
            if (active) return;
            active = true;
            heartbeat();
        },
        stop,
    };
}

// An event arriving during an HTTP write/read must be deferred, not discarded.
export function createChatUpdateQueue(run: () => Promise<void>, busy: () => boolean) {
    let dirty = false;
    let running = false;
    let stopped = false;
    async function flush() {
        if (stopped || running || !dirty || busy()) return;
        running = true;
        dirty = false;
        try {
            await run();
        } catch {
            /* The owning view presents read failures. */
        } finally {
            running = false;
            if (dirty && !stopped && !busy()) void flush();
        }
    }
    return {
        request() {
            dirty = true;
            void flush();
        },
        resume() {
            void flush();
        },
        stop() {
            stopped = true;
            dirty = false;
        },
    };
}
