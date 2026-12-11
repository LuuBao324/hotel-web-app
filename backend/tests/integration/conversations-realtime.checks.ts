import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import type { TestContext } from 'node:test';
import express from 'express';
import { io as connectClient, type Socket } from 'socket.io-client';
import { hash } from 'argon2';
import { SignJWT } from 'jose';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { createConversationService } from '../../src/modules/conversations/conversations.service.js';
import { createChatRealtimeServer } from '../../src/modules/conversations/conversations.realtime.js';
import { subscribeConversationChanges } from '../../src/modules/conversations/conversations.events.js';
import {
    createGuestConversationsRouter,
    createStaffConversationsRouter,
} from '../../src/modules/conversations/conversations.routes.js';
import { createPostgresRateLimiter } from '../../src/shared/postgres-rate-limit.js';
import { errorHandler } from '../../src/middleware/error-handler.js';

function event(socket: Socket, name: string, timeout = 4000): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off(name, received);
            reject(new Error(`Missing socket event: ${name}`));
        }, timeout);
        function received(value: unknown) {
            clearTimeout(timer);
            socket.off(name, received);
            resolve(value);
        }
        socket.on(name, received);
    });
}

export async function runRealtimeChecks(context: TestContext, database: PrismaClient) {
    const origin = 'http://127.0.0.1:5173';
    const secret = randomBytes(48).toString('hex');
    const identity = createIdentityService(database, secret);
    const service = createConversationService(database);
    const staff = await database.staffUser.create({
        data: {
            normalizedEmail: `realtime-${randomUUID()}@example.test`,
            role: 'RECEPTIONIST',
            passwordHash: await hash('Fictional-realtime-password'),
        },
    });
    const session = await identity.login(
        { email: staff.normalizedEmail, password: 'Fictional-realtime-password' },
        'realtime-test',
    );
    const limit = createPostgresRateLimiter(database, secret, 'realtime-integration');
    let connectionLimit = 120;
    const app = express();
    app.use(express.json());
    app.use('/conversations', createGuestConversationsRouter(database, origin, secret));
    app.use('/staff/conversations', createStaffConversationsRouter(database, identity, origin));
    app.use(errorHandler);
    const http = createServer(app);
    const realtime = createChatRealtimeServer(http, origin, service, {
        identity,
        trustProxyHops: 1,
        limit: (scope, value, count) =>
            limit(scope, value, scope === 'connect-ip' ? connectionLimit : count),
    });
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const address = http.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}`;
    const sockets: Socket[] = [];
    function socket(auth: unknown, requestOrigin = origin, forwarded = '198.51.100.231') {
        const client = connectClient(url, {
            auth: typeof auth === 'object' && auth !== null ? auth : {},
            autoConnect: false,
            reconnection: false,
            forceNew: true,
            transports: ['websocket'],
            extraHeaders: { Origin: requestOrigin, 'X-Forwarded-For': forwarded },
        });
        sockets.push(client);
        return client;
    }
    async function open(auth: unknown, requestOrigin = origin, forwarded?: string) {
        const client = socket(auth, requestOrigin, forwarded);
        const ready = new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Socket did not become ready')), 4000);
            client.once('chat:ready', () => {
                clearTimeout(timer);
                resolve();
            });
            client.once('connect_error', (error) => {
                clearTimeout(timer);
                reject(error);
            });
        });
        client.connect();
        await ready;
        return client;
    }
    async function denied(auth: unknown, requestOrigin = origin, forwarded?: string) {
        const client = socket(auth, requestOrigin, forwarded);
        const error = event(client, 'connect_error');
        client.connect();
        const result = await error;
        assert.equal(client.connected, false);
        client.disconnect();
        return result;
    }
    const guestAuth = (created: Awaited<ReturnType<typeof service.create>>) => ({
        kind: 'GUEST',
        conversationId: created.conversation.id,
        token: created.accessToken,
    });
    const post = (path: string, token: string, body: unknown) =>
        fetch(url + path, {
            method: 'POST',
            headers: {
                Origin: origin,
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
        });
    try {
        await context.test(
            'polling without Origin requires exact host and same-origin fetch metadata',
            async () => {
                async function handshake(headers: Record<string, string>) {
                    return new Promise<number>((resolve, reject) => {
                        const request = httpRequest(
                            url + '/socket.io/?EIO=4&transport=polling',
                            { headers },
                            (response) => {
                                response.resume();
                                response.once('end', () => resolve(response.statusCode ?? 0));
                            },
                        );
                        request.once('error', reject);
                        request.end();
                    });
                }
                assert.equal(await handshake({}), 403);
                assert.equal(await handshake({ Host: new URL(origin).host }), 403);
                assert.equal(
                    await handshake({ Host: 'untrusted.example', 'Sec-Fetch-Site': 'same-origin' }),
                    403,
                );
                assert.equal(
                    await handshake({ Host: new URL(origin).host, 'Sec-Fetch-Site': 'cross-site' }),
                    403,
                );
                assert.equal(
                    await handshake({
                        Host: new URL(origin).host,
                        'Sec-Fetch-Site': 'same-origin',
                    }),
                    200,
                );
            },
        );
        await context.test(
            'polling-only clients receive committed message and composing hints without WebSocket',
            async () => {
                const created = await service.create('Polling transport guest');
                const staffClient = connectClient(url, {
                    auth: { kind: 'STAFF', token: session.accessToken },
                    transports: ['polling'],
                    autoConnect: false,
                    reconnection: false,
                    extraHeaders: { Origin: origin, 'X-Forwarded-For': '198.51.100.231' },
                });
                sockets.push(staffClient);
                const ready = event(staffClient, 'chat:ready');
                staffClient.connect();
                await ready;
                assert.equal(staffClient.io.engine.transport.name, 'polling');
                const guestClient = await open(guestAuth(created));
                const changed = event(staffClient, 'conversation:updated');
                const response = await post(
                    `/conversations/${created.conversation.id}/messages`,
                    created.accessToken,
                    {
                        clientMessageId: randomUUID(),
                        content: 'Fictional polling message.',
                    },
                );
                assert.equal(response.status, 200);
                assert.deepEqual(await changed, { conversationId: created.conversation.id });
                const composing = event(staffClient, 'conversation:typing');
                guestClient.emit('typing:update', {
                    conversationId: created.conversation.id,
                    typing: true,
                });
                assert.deepEqual(await composing, {
                    conversationId: created.conversation.id,
                    sender: 'GUEST',
                    typing: true,
                });
                const stoppedTyping = event(staffClient, 'conversation:typing');
                guestClient.emit('typing:update', {
                    conversationId: created.conversation.id,
                    typing: false,
                });
                assert.deepEqual(await stoppedTyping, {
                    conversationId: created.conversation.id,
                    sender: 'GUEST',
                    typing: false,
                });
                guestClient.disconnect();
                staffClient.disconnect();
            },
        );
        await context.test(
            'handshakes reject missing, malformed, foreign conversation tokens and wrong origins',
            async () => {
                const first = await service.create('Fictional socket guest');
                const second = await service.create('Other fictional guest');
                for (const auth of [
                    {},
                    { ...guestAuth(first), token: second.accessToken },
                    { ...guestAuth(first), role: 'ADMIN' },
                    { kind: 'STAFF', token: first.accessToken },
                ]) {
                    const result = await denied(auth);
                    assert.ok(result instanceof Error);
                    assert.equal(result.message, 'CHAT_ACCESS_DENIED');
                }
                await denied(guestAuth(first), 'https://untrusted.example');
            },
        );
        await context.test(
            'real guest/staff HTTP writes push private ID-only hints after commit without exposing another guest room',
            async () => {
                const first = await service.create('Realtime guest');
                const other = await service.create('Unrelated guest');
                const guest = await open(guestAuth(first));
                const unrelated = await open(guestAuth(other));
                const receptionist = await open({ kind: 'STAFF', token: session.accessToken });
                const foreign: unknown[] = [];
                unrelated.on('conversation:updated', (value: unknown) => foreign.push(value));
                const received = event(guest, 'conversation:updated');
                const inbox = event(receptionist, 'inbox:updated');
                const messageId = randomUUID();
                const sent = await post(
                    `/conversations/${first.conversation.id}/messages`,
                    first.accessToken,
                    { clientMessageId: messageId, content: 'Fictional guest asks reception.' },
                );
                assert.equal(sent.status, 200);
                assert.deepEqual(await received, { conversationId: first.conversation.id });
                await inbox;
                assert.equal(
                    await database.chatMessage.count({
                        where: {
                            conversationId: first.conversation.id,
                            clientMessageId: messageId,
                        },
                    }),
                    1,
                );
                assert.deepEqual(foreign, []);
                const replied = event(guest, 'conversation:updated');
                const response = await post(
                    `/staff/conversations/${first.conversation.id}/messages`,
                    session.accessToken,
                    { clientMessageId: randomUUID(), content: 'Fictional reception reply.' },
                );
                assert.equal(response.status, 200);
                await replied;
                assert.equal(
                    (
                        await service.read(
                            first.conversation.id,
                            { kind: 'GUEST', token: first.accessToken },
                            0,
                        )
                    ).messages.length,
                    2,
                );
                guest.disconnect();
                unrelated.disconnect();
                receptionist.disconnect();
            },
        );
        await context.test(
            'duplicate submissions allocate one message and failed writes publish no hint',
            async () => {
                const guest = await service.create('Retry guest');
                const observed: string[] = [];
                const stop = subscribeConversationChanges((id) => observed.push(id));
                try {
                    const input = {
                        clientMessageId: randomUUID(),
                        content: 'Exactly one persisted message',
                    };
                    const actor = { kind: 'GUEST' as const, token: guest.accessToken };
                    await service.send(guest.conversation.id, actor, input);
                    await service.send(guest.conversation.id, actor, input);
                    assert.equal(
                        await database.chatMessage.count({
                            where: { conversationId: guest.conversation.id },
                        }),
                        1,
                    );
                    const count = observed.length;
                    await assert.rejects(
                        service.send(guest.conversation.id, actor, {
                            ...input,
                            content: 'Conflicting content',
                        }),
                    );
                    assert.equal(observed.length, count);
                } finally {
                    stop();
                }
            },
        );
        await context.test(
            'rejoining after disconnect permits authoritative sequence recovery and closure updates',
            async () => {
                const guest = await service.create('Reconnect guest');
                const client = await open(guestAuth(guest));
                await service.send(
                    guest.conversation.id,
                    { kind: 'STAFF', staffId: staff.id },
                    { clientMessageId: randomUUID(), content: 'Before disconnect' },
                );
                client.disconnect();
                await service.send(
                    guest.conversation.id,
                    { kind: 'STAFF', staffId: staff.id },
                    { clientMessageId: randomUUID(), content: 'During disconnect' },
                );
                const ready = event(client, 'chat:ready');
                client.connect();
                await ready;
                const recovered = await service.read(
                    guest.conversation.id,
                    { kind: 'GUEST', token: guest.accessToken },
                    1,
                );
                assert.equal(recovered.messages[0]?.content, 'During disconnect');
                const closed = event(client, 'conversation:updated');
                await service.close(guest.conversation.id, { kind: 'STAFF', staffId: staff.id });
                await closed;
                assert.equal(
                    (
                        await service.read(
                            guest.conversation.id,
                            { kind: 'GUEST', token: guest.accessToken },
                            2,
                        )
                    ).canReply,
                    false,
                );
                client.disconnect();
            },
        );
        await context.test(
            'disabled staff are disconnected before receiving further inbox hints',
            async () => {
                const receptionist = await open({ kind: 'STAFF', token: session.accessToken });
                const received: unknown[] = [];
                receptionist.on('inbox:updated', (value: unknown) => received.push(value));
                const disconnected = event(receptionist, 'disconnect');
                await database.staffUser.update({
                    where: { id: staff.id },
                    data: { isActive: false },
                });
                const guest = await service.create('Revocation check');
                try {
                    await service.send(
                        guest.conversation.id,
                        { kind: 'GUEST', token: guest.accessToken },
                        {
                            clientMessageId: randomUUID(),
                            content: 'Must not notify disabled staff',
                        },
                    );
                    await disconnected;
                    assert.deepEqual(received, []);
                    await denied({ kind: 'STAFF', token: session.accessToken });
                } finally {
                    await database.staffUser.update({
                        where: { id: staff.id },
                        data: { isActive: true },
                    });
                }
            },
        );
        await context.test(
            'guest subscriptions disconnect at their database expiry and cannot reconnect',
            async () => {
                const guest = await service.create('Short guest lease');
                await database.$executeRaw`UPDATE conversations SET expires_at=clock_timestamp()+INTERVAL '1.5 seconds' WHERE id=${guest.conversation.id}::uuid`;
                const client = await open(guestAuth(guest));
                await event(client, 'disconnect');
                const result = await denied(guestAuth(guest));
                assert.ok(result instanceof Error);
                assert.equal(result.message, 'CHAT_ACCESS_DENIED');
            },
        );
        await context.test(
            'typing is scoped, server-attributed, throttled and never stored as a message',
            async () => {
                const first = await service.create('Typing scope guest');
                const second = await service.create('Unrelated typing guest');
                const guest = await open(guestAuth(first));
                const other = await open(guestAuth(second));
                const receptionist = await open({ kind: 'STAFF', token: session.accessToken });
                const seen: unknown[] = [];
                const foreign: unknown[] = [];
                receptionist.on('conversation:typing', (notice: unknown) => seen.push(notice));
                other.on('conversation:typing', (notice: unknown) => foreign.push(notice));
                const started = event(receptionist, 'conversation:typing');
                guest.emit('typing:update', {
                    conversationId: first.conversation.id,
                    typing: true,
                });
                assert.deepEqual(await started, {
                    conversationId: first.conversation.id,
                    sender: 'GUEST',
                    typing: true,
                });
                for (let i = 0; i < 20; i++)
                    guest.emit('typing:update', {
                        conversationId: first.conversation.id,
                        typing: true,
                    });
                const stopped = event(receptionist, 'conversation:typing');
                guest.emit('typing:update', {
                    conversationId: first.conversation.id,
                    typing: false,
                });
                assert.deepEqual(await stopped, {
                    conversationId: first.conversation.id,
                    sender: 'GUEST',
                    typing: false,
                });
                assert.equal(seen.length, 2);
                guest.emit('typing:update', {
                    conversationId: second.conversation.id,
                    typing: true,
                });
                guest.emit('typing:update', {
                    conversationId: first.conversation.id,
                    typing: true,
                    sender: 'STAFF',
                });
                const barrier = event(receptionist, 'conversation:typing');
                other.emit('typing:update', {
                    conversationId: second.conversation.id,
                    typing: true,
                });
                assert.deepEqual(await barrier, {
                    conversationId: second.conversation.id,
                    sender: 'GUEST',
                    typing: true,
                });
                assert.equal(seen.length, 3);
                assert.deepEqual(foreign, []);
                assert.equal(
                    await database.chatMessage.count({
                        where: {
                            conversationId: { in: [first.conversation.id, second.conversation.id] },
                        },
                    }),
                    0,
                );
                guest.disconnect();
                other.disconnect();
                receptionist.disconnect();
            },
        );
        await context.test(
            'multiple staff typists aggregate without one stop hiding another typist',
            async () => {
                const created = await service.create('Aggregate typing guest');
                const unrelated = await service.create('Other aggregate guest');
                const guest = await open(guestAuth(created));
                const other = await open(guestAuth(unrelated));
                const first = await open({ kind: 'STAFF', token: session.accessToken });
                const second = await open({ kind: 'STAFF', token: session.accessToken });
                const unexpected: unknown[] = [];
                other.on('conversation:typing', (notice: unknown) => unexpected.push(notice));
                for (const staffSocket of [first, second]) {
                    const notice = event(guest, 'conversation:typing');
                    staffSocket.emit('typing:update', {
                        conversationId: created.conversation.id,
                        typing: true,
                    });
                    assert.deepEqual(await notice, {
                        conversationId: created.conversation.id,
                        sender: 'STAFF',
                        typing: true,
                    });
                }
                const stillTyping = event(guest, 'conversation:typing');
                first.emit('typing:update', {
                    conversationId: created.conversation.id,
                    typing: false,
                });
                assert.deepEqual(await stillTyping, {
                    conversationId: created.conversation.id,
                    sender: 'STAFF',
                    typing: true,
                });
                const stopped = event(guest, 'conversation:typing');
                second.emit('typing:update', {
                    conversationId: created.conversation.id,
                    typing: false,
                });
                assert.deepEqual(await stopped, {
                    conversationId: created.conversation.id,
                    sender: 'STAFF',
                    typing: false,
                });
                assert.deepEqual(unexpected, []);
                for (const client of [guest, other, first, second]) client.disconnect();
            },
        );
        await context.test(
            'typing leases clear on missing stop, disconnect and conversation closure',
            async () => {
                const created = await service.create('Typing expiry guest');
                const guest = await open(guestAuth(created));
                const staffSocket = await open({ kind: 'STAFF', token: session.accessToken });
                let notice = event(staffSocket, 'conversation:typing');
                guest.emit('typing:update', {
                    conversationId: created.conversation.id,
                    typing: true,
                });
                await notice;
                const expired = await event(staffSocket, 'conversation:typing', 6000);
                assert.deepEqual(expired, {
                    conversationId: created.conversation.id,
                    sender: 'GUEST',
                    typing: false,
                });
                notice = event(staffSocket, 'conversation:typing');
                guest.emit('typing:update', {
                    conversationId: created.conversation.id,
                    typing: true,
                });
                await notice;
                const disconnected = event(staffSocket, 'conversation:typing');
                guest.disconnect();
                assert.deepEqual(await disconnected, {
                    conversationId: created.conversation.id,
                    sender: 'GUEST',
                    typing: false,
                });
                const rejoined = await open(guestAuth(created));
                notice = event(staffSocket, 'conversation:typing');
                rejoined.emit('typing:update', {
                    conversationId: created.conversation.id,
                    typing: true,
                });
                await notice;
                const closed = event(staffSocket, 'conversation:typing');
                await service.close(created.conversation.id, { kind: 'STAFF', staffId: staff.id });
                assert.deepEqual(await closed, {
                    conversationId: created.conversation.id,
                    sender: 'GUEST',
                    typing: false,
                });
                assert.equal(
                    await service.canType(created.conversation.id, {
                        kind: 'GUEST',
                        token: created.accessToken,
                    }),
                    false,
                );
                rejoined.disconnect();
                staffSocket.disconnect();
            },
        );
        await context.test('disabled staff cannot receive typing metadata', async () => {
            const created = await service.create('Typing recipient revocation');
            const guest = await open(guestAuth(created));
            const staffSocket = await open({ kind: 'STAFF', token: session.accessToken });
            const notices: unknown[] = [];
            staffSocket.on('conversation:typing', (notice: unknown) => notices.push(notice));
            const disconnected = event(staffSocket, 'disconnect');
            await database.staffUser.update({ where: { id: staff.id }, data: { isActive: false } });
            try {
                guest.emit('typing:update', {
                    conversationId: created.conversation.id,
                    typing: true,
                });
                await disconnected;
                assert.deepEqual(notices, []);
            } finally {
                await database.staffUser.update({
                    where: { id: staff.id },
                    data: { isActive: true },
                });
                guest.disconnect();
                staffSocket.disconnect();
            }
        });
        await context.test('staff socket lifetime follows verified JWT expiry', async () => {
            const token = await new SignJWT({ token_use: 'staff_access' })
                .setProtectedHeader({ alg: 'HS256', typ: 'at+jwt' })
                .setIssuer('hotel-api')
                .setAudience('hotel-staff')
                .setSubject(staff.id)
                .setIssuedAt()
                .setJti(randomUUID())
                .setExpirationTime(Math.floor(Date.now() / 1000) + 2)
                .sign(new TextEncoder().encode(secret));
            const client = await open({ kind: 'STAFF', token });
            await event(client, 'disconnect');
            const result = await denied({ kind: 'STAFF', token });
            assert.ok(result instanceof Error);
            assert.equal(result.message, 'CHAT_ACCESS_DENIED');
        });
        await context.test(
            'connection attempts are throttled by the configured trusted-hop address',
            async () => {
                const guest = await service.create('Throttle guest');
                connectionLimit = 2;
                try {
                    for (let i = 0; i < 2; i++)
                        (await open(guestAuth(guest), origin, '198.51.100.232')).disconnect();
                    const result = await denied(guestAuth(guest), origin, '198.51.100.232');
                    assert.ok(result instanceof Error);
                    assert.equal(result.message, 'CHAT_RATE_LIMITED');
                } finally {
                    connectionLimit = 120;
                }
            },
        );
    } finally {
        for (const client of sockets) client.disconnect();
        await new Promise<void>((resolve, reject) => {
            void realtime.close((error) => (error ? reject(error) : resolve()));
        });
    }
}
