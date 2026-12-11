import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import type { createConversationService } from './conversations.service.js';
import type { IdentityService } from '../identity/identity.service.js';
import type { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { subscribeConversationChanges } from './conversations.events.js';

type ConversationService = ReturnType<typeof createConversationService>;
type NoEvents = Record<never, never>;
interface ClientEvents {
    'typing:update': (notice: { conversationId: string; typing: boolean }) => void;
}
interface ServerEvents {
    'chat:ready': () => void;
    'conversation:updated': (notice: { conversationId: string }) => void;
    'inbox:updated': () => void;
    'conversation:typing': (notice: {
        conversationId: string;
        sender: 'GUEST' | 'STAFF';
        typing: boolean;
    }) => void;
}
interface ChatSocketData {
    kind?: 'GUEST' | 'STAFF';
}
type ChatSocket = Socket<ClientEvents, ServerEvents, NoEvents, ChatSocketData>;
const typingSchema = z.object({ conversationId: z.uuid(), typing: z.boolean() }).strict();
const handshakeSchema = z.union([
    z
        .object({
            kind: z.literal('GUEST').default('GUEST'),
            conversationId: z.uuid(),
            token: z.string().regex(/^hc1_[A-Za-z0-9_-]{43}$/),
        })
        .strict(),
    z.object({ kind: z.literal('STAFF'), token: z.string().min(1).max(2048) }).strict(),
]);
type Credentials = z.infer<typeof handshakeSchema>;
interface Options {
    identity: IdentityService;
    limit: ReturnType<typeof createPostgresRateLimiter>;
    trustProxyHops: number;
}

function clientAddress(request: IncomingMessage, trustedHops: number): string {
    // Match the application's explicit zero/one-hop deployment policy. Never use
    // the leftmost forwarded value supplied by an arbitrary client.
    if (trustedHops === 1) {
        const forwarded = request.headers['x-forwarded-for'];
        const candidate =
            typeof forwarded === 'string' ? forwarded.split(',').at(-1)?.trim() : undefined;
        if (candidate && isIP(candidate)) return candidate;
    }
    return request.socket.remoteAddress ?? 'unknown';
}

export function createChatRealtimeServer(
    httpServer: HttpServer,
    webOrigin: string,
    conversationService: ConversationService,
    options: Options,
) {
    const io = new Server<ClientEvents, ServerEvents, NoEvents, ChatSocketData>(httpServer, {
        serveClient: false,
        maxHttpBufferSize: 8 * 1024,
        cors: { origin: webOrigin, methods: ['GET', 'POST'] },
        allowRequest(request, callback) {
            // Same-origin polling GETs can omit Origin. Require browser fetch
            // metadata and the exact public host in that case; never accept an
            // absent Origin on a WebSocket upgrade or a cross-site request.
            const sameOriginPolling =
                request.headers.origin === undefined &&
                request.headers.upgrade === undefined &&
                request.headers['sec-fetch-site'] === 'same-origin' &&
                request.headers.host === new URL(webOrigin).host;
            callback(null, request.headers.origin === webOrigin || sameOriginPolling);
        },
        connectTimeout: 10000,
    });
    // Raw credentials stay process-local, outside socket.data / adapter metadata.
    const credentials = new WeakMap<ChatSocket, Credentials>();
    const deadlines = new WeakMap<ChatSocket, number>();
    let stopped = false;
    let running = false;
    const pending = new Set<string>();
    const typingLeases = new Map<
        ChatSocket,
        { id: string; sender: 'GUEST' | 'STAFF'; timer: ReturnType<typeof setTimeout> }
    >();
    const typingVersions = new WeakMap<ChatSocket, number>();
    const lastTyping = new WeakMap<ChatSocket, number>();
    const processingTyping = new WeakSet<ChatSocket>();
    const typingTargets = new WeakMap<ChatSocket, string>();

    async function typingAllowed(auth: Credentials, id: string) {
        if (auth.kind === 'GUEST') {
            if (auth.conversationId !== id) return false;
            return conversationService.canType(id, { kind: 'GUEST', token: auth.token });
        }
        const staff = await options.identity.authorizeRealtime(auth.token);
        return conversationService.canType(id, { kind: 'STAFF', staffId: staff.staffId });
    }
    async function broadcastTyping(id: string, sender: 'GUEST' | 'STAFF') {
        for (const recipient of io.sockets.sockets.values()) {
            const auth = credentials.get(recipient);
            if (
                !auth ||
                auth.kind === sender ||
                (auth.kind === 'GUEST' && auth.conversationId !== id)
            )
                continue;
            try {
                if ((await authorize(auth)) <= 0) throw new Error('Expired');
                if (!recipient.connected || stopped) continue;
                // Calculate after authorization: a stop/new lease may race that read.
                const typing = [...typingLeases.values()].some(
                    (lease) => lease.id === id && lease.sender === sender,
                );
                recipient.volatile.emit('conversation:typing', {
                    conversationId: id,
                    sender,
                    typing,
                });
            } catch {
                recipient.disconnect(true);
            }
        }
    }
    function clearTyping(socket: ChatSocket) {
        const lease = typingLeases.get(socket);
        if (!lease) return;
        clearTimeout(lease.timer);
        typingLeases.delete(socket);
        void broadcastTyping(lease.id, lease.sender);
    }
    async function updateTyping(socket: ChatSocket, raw: unknown) {
        const parsed = typingSchema.safeParse(raw);
        const auth = credentials.get(socket);
        if (!parsed.success || !auth || stopped) return;
        const { conversationId: id, typing } = parsed.data;
        if (auth.kind === 'GUEST' && auth.conversationId !== id) return;
        if (!typing) {
            typingVersions.set(socket, (typingVersions.get(socket) ?? 0) + 1);
            if (typingLeases.get(socket)?.id === id) clearTyping(socket);
            return;
        }
        if (processingTyping.has(socket) || Date.now() - (lastTyping.get(socket) ?? 0) < 1000)
            return;
        lastTyping.set(socket, Date.now());
        const version = (typingVersions.get(socket) ?? 0) + 1;
        typingVersions.set(socket, version);
        processingTyping.add(socket);
        typingTargets.set(socket, id);
        try {
            const allowed = await typingAllowed(auth, id);
            if (!socket.connected || stopped || typingVersions.get(socket) !== version) return;
            if (!allowed) {
                clearTyping(socket);
                return;
            }
            const previous = typingLeases.get(socket);
            if (previous?.id !== id) clearTyping(socket);
            else clearTimeout(previous.timer);
            const timer = setTimeout(() => clearTyping(socket), 4000);
            timer.unref();
            typingLeases.set(socket, { id, sender: auth.kind, timer });
            await broadcastTyping(id, auth.kind);
        } catch {
            clearTyping(socket);
        } finally {
            processingTyping.delete(socket);
            typingTargets.delete(socket);
        }
    }

    async function authorize(auth: Credentials): Promise<number> {
        if (auth.kind === 'GUEST') {
            const guest = await conversationService.authorizeGuestSubscription(
                auth.conversationId,
                auth.token,
            );
            return Math.min(guest.remainingMs, 24 * 60 * 60 * 1000);
        }
        const staff = await options.identity.authorizeRealtime(auth.token);
        return staff.expiresAt - Date.now();
    }
    io.use(async (socket, next) => {
        try {
            await options.limit(
                'connect-ip',
                clientAddress(socket.request, options.trustProxyHops),
                120,
            );
            const rawAuth: unknown = socket.handshake.auth;
            const parsed = handshakeSchema.safeParse(rawAuth);
            if (!parsed.success || io.engine.clientsCount > 500) {
                next(new Error('CHAT_ACCESS_DENIED'));
                return;
            }
            await options.limit('connect-credential', parsed.data.token, 60);
            const remainingMs = await authorize(parsed.data);
            if (remainingMs <= 0 || socket.conn.readyState !== 'open') {
                next(new Error('CHAT_ACCESS_DENIED'));
                return;
            }
            credentials.set(socket, parsed.data);
            deadlines.set(socket, remainingMs);
            socket.data.kind = parsed.data.kind;
            next();
        } catch (error) {
            next(
                new Error(
                    error instanceof HttpError && error.status === 429
                        ? 'CHAT_RATE_LIMITED'
                        : 'CHAT_ACCESS_DENIED',
                ),
            );
        }
    });
    io.on('connection', async (socket) => {
        const auth = credentials.get(socket);
        const remainingMs = deadlines.get(socket);
        if (!auth || !remainingMs) {
            socket.disconnect(true);
            return;
        }
        const expiryTimer = setTimeout(() => socket.disconnect(true), remainingMs);
        expiryTimer.unref();
        socket.once('disconnect', () => {
            clearTimeout(expiryTimer);
            typingVersions.set(socket, (typingVersions.get(socket) ?? 0) + 1);
            clearTyping(socket);
            credentials.delete(socket);
        });
        socket.on('typing:update', (raw: unknown) => {
            void updateTyping(socket, raw);
        });
        try {
            await socket.join(
                auth.kind === 'GUEST' ? `conversation:${auth.conversationId}` : 'staff-inbox',
            );
            if (socket.connected) socket.emit('chat:ready');
        } catch {
            socket.disconnect(true);
        }
    });

    async function notify() {
        if (running || stopped) return;
        running = true;
        try {
            while (pending.size && !stopped) {
                const ids = [...pending];
                pending.clear();
                for (const socket of io.sockets.sockets.values()) {
                    const auth = credentials.get(socket);
                    if (!auth || (auth.kind === 'GUEST' && !ids.includes(auth.conversationId)))
                        continue;
                    try {
                        // A long-lived connection never freezes account/expiry permission.
                        const remainingMs = await authorize(auth);
                        if (remainingMs <= 0) throw new Error('Expired');
                        if (!socket.connected || stopped) continue;
                        if (auth.kind === 'GUEST')
                            socket.emit('conversation:updated', {
                                conversationId: auth.conversationId,
                            });
                        else {
                            socket.emit('inbox:updated');
                            for (const conversationId of ids)
                                socket.emit('conversation:updated', { conversationId });
                        }
                    } catch {
                        socket.disconnect(true);
                    }
                }
            }
        } finally {
            running = false;
        }
    }
    const unsubscribe = subscribeConversationChanges((id) => {
        if (stopped) return;
        for (const socket of io.sockets.sockets.values()) {
            if (typingTargets.get(socket) === id)
                typingVersions.set(socket, (typingVersions.get(socket) ?? 0) + 1);
        }
        for (const [socket, lease] of typingLeases) {
            const auth = credentials.get(socket);
            if (lease.id === id && auth)
                void typingAllowed(auth, id)
                    .then((allowed) => {
                        if (!allowed && typingLeases.get(socket)?.id === id) {
                            typingVersions.set(socket, (typingVersions.get(socket) ?? 0) + 1);
                            clearTyping(socket);
                        }
                    })
                    .catch(() => {
                        if (typingLeases.get(socket)?.id === id) clearTyping(socket);
                    });
        }
        pending.add(id);
        void notify().catch(() => {
            /* HTTP cursor reconciliation recovers missed hints. */
        });
    });
    return {
        io,
        close(callback?: (error?: Error) => void) {
            stopped = true;
            pending.clear();
            for (const lease of typingLeases.values()) clearTimeout(lease.timer);
            typingLeases.clear();
            unsubscribe();
            return io.close(callback);
        },
    };
}
