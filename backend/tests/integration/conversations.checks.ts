import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import express from 'express';
import { hash } from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createConversationService } from '../../src/modules/conversations/conversations.service.js';
import {
    createGuestConversationsRouter,
    createStaffConversationsRouter,
} from '../../src/modules/conversations/conversations.routes.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { errorHandler } from '../../src/middleware/error-handler.js';

export async function runConversationChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    rootUrl: string,
) {
    const secret = randomBytes(48).toString('hex');
    const origin = 'http://127.0.0.1:5173';
    const identity = createIdentityService(database, secret);
    const service = createConversationService(database);
    const other = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 2 }) });
    const password = 'Fictional-chat-staff-2027';
    const passwordHash = await hash(password);
    const admin = await database.staffUser.create({
        data: {
            normalizedEmail: `chat-admin-${randomUUID()}@example.test`,
            passwordHash,
            role: 'ADMIN',
        },
    });
    const receptionist = await database.staffUser.create({
        data: {
            normalizedEmail: `chat-reader-${randomUUID()}@example.test`,
            passwordHash,
            role: 'RECEPTIONIST',
        },
    });
    const tokens = await Promise.all(
        [admin, receptionist].map((staff) =>
            identity
                .login({ email: staff.normalizedEmail, password }, 'chat-test')
                .then((value) => value.accessToken),
        ),
    );
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use('/conversations', createGuestConversationsRouter(database, origin, secret));
    app.use('/staff/conversations', createStaffConversationsRouter(database, identity, origin));
    app.use(errorHandler);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    let sequence = 1;
    const request = (
        path: string,
        token?: string,
        body?: unknown,
        ip = `198.51.100.${sequence++}`,
        requestOrigin = origin,
    ) =>
        fetch(base + path, {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
                'X-Forwarded-For': ip,
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...(body === undefined
                    ? {}
                    : { Origin: requestOrigin, 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
    const create = () => service.create('Fictional Chat Guest');
    try {
        await context.test(
            'guest credentials are hashed, scoped and cannot be substituted by references, staff tokens or query credentials',
            async () => {
                const first = await create();
                const second = await create();
                const id = first.conversation.id;
                const raw = await database.conversation.findUniqueOrThrow({ where: { id } });
                assert.ok(!JSON.stringify(raw).includes(first.accessToken));
                assert.match(raw.tokenHash, /^[0-9a-f]{64}$/);
                for (const token of [
                    undefined,
                    second.accessToken,
                    tokens[0],
                    'H-' + 'A'.repeat(24),
                ]) {
                    const response = await request(`/conversations/${id}/messages`, token);
                    assert.equal(response.status, 401);
                    assert.equal(response.headers.get('cache-control'), 'no-store');
                }
                assert.equal(
                    (
                        await request(
                            `/conversations/${id}/messages?accessToken=${first.accessToken}`,
                        )
                    ).status,
                    422,
                );
                const ok = await request(`/conversations/${id}/messages`, first.accessToken);
                assert.equal(ok.status, 200);
                assert.equal(ok.headers.get('referrer-policy'), 'no-referrer');
                const data = (await ok.json()).data;
                assert.deepEqual(data.messages, []);
                assert.equal(data.canReply, true);
                assert.ok(!JSON.stringify(data).includes('tokenHash'));
                assert.equal(
                    (
                        await fetch(rootUrl + '/api/v1/conversations/status').then((value) =>
                            value.json(),
                        )
                    ).data.enabled,
                    false,
                );
                assert.equal(
                    (
                        await fetch(rootUrl + '/api/v1/conversations', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ displayName: 'Guest' }),
                        })
                    ).status,
                    404,
                );
            },
        );
        await context.test(
            'validation, Origin and shared PostgreSQL throttling bound public writes',
            async () => {
                assert.equal(
                    (
                        await request('/conversations', undefined, {
                            displayName: 'Guest',
                            sender: 'STAFF',
                        })
                    ).status,
                    422,
                );
                assert.equal(
                    (
                        await request(
                            '/conversations',
                            undefined,
                            { displayName: 'Guest' },
                            undefined,
                            'https://foreign.example',
                        )
                    ).status,
                    403,
                );
                for (let index = 0; index < 5; index++)
                    assert.equal(
                        (
                            await request(
                                '/conversations',
                                undefined,
                                { displayName: 'Rate fixture' },
                                '203.0.113.50',
                            )
                        ).status,
                        201,
                    );
                assert.equal(
                    (
                        await request(
                            '/conversations',
                            undefined,
                            { displayName: 'Rate fixture' },
                            '203.0.113.50',
                        )
                    ).status,
                    429,
                );
                const chat = await create();
                for (const content of [
                    '',
                    ' '.repeat(10),
                    'x'.repeat(2001),
                    String.fromCharCode(0),
                    String.fromCharCode(0xd800),
                ])
                    assert.equal(
                        (
                            await request(
                                `/conversations/${chat.conversation.id}/messages`,
                                chat.accessToken,
                                { clientMessageId: randomUUID(), content },
                            )
                        ).status,
                        422,
                    );
                assert.equal(
                    (
                        await request(
                            `/conversations/${chat.conversation.id}/messages`,
                            chat.accessToken,
                            { clientMessageId: randomUUID(), content: 'Hello', sender: 'STAFF' },
                        )
                    ).status,
                    422,
                );
            },
        );
        await context.test(
            'guest sends and staff replies persist once with immutable submission identity and ordered cursors',
            async () => {
                const chat = await create();
                const id = chat.conversation.id;
                const input = {
                    clientMessageId: randomUUID(),
                    content: '<script>literal text only</script>',
                };
                const first = await request(
                    `/conversations/${id}/messages`,
                    chat.accessToken,
                    input,
                );
                assert.equal(first.status, 200);
                const replay = await request(
                    `/conversations/${id}/messages`,
                    chat.accessToken,
                    input,
                );
                assert.equal(replay.status, 200);
                assert.deepEqual(await first.json(), await replay.json());
                assert.equal(
                    (
                        await request(`/conversations/${id}/messages`, chat.accessToken, {
                            ...input,
                            content: 'Changed',
                        })
                    ).status,
                    409,
                );
                for (const token of tokens) {
                    const reply = await request(`/staff/conversations/${id}/messages`, token, {
                        clientMessageId: randomUUID(),
                        content: 'Hotel team reply',
                    });
                    assert.equal(reply.status, 200);
                }
                const read = (
                    await (
                        await request(`/conversations/${id}/messages?after=1`, chat.accessToken)
                    ).json()
                ).data;
                assert.deepEqual(
                    read.messages.map((message: { sequence: number }) => message.sequence),
                    [2, 3],
                );
                assert.ok(!JSON.stringify(read).includes('staffUserId'));
                assert.equal(
                    (await request(`/staff/conversations/${id}/messages`, chat.accessToken)).status,
                    401,
                );
                const inbox = (await (await request('/staff/conversations', tokens[0])).json())
                    .data;
                assert.ok(inbox.conversations.some((row: { id: string }) => row.id === id));
                assert.ok(
                    !inbox.conversations.some(
                        (row: { messageCount: number }) => row.messageCount === 0,
                    ),
                );
            },
        );
        await context.test(
            'independent database clients serialize simultaneous duplicate and different messages',
            async () => {
                const chat = await create();
                const actor = { kind: 'GUEST' as const, token: chat.accessToken };
                const input = { clientMessageId: randomUUID(), content: 'One submission' };
                const peer = createConversationService(other);
                const duplicate = await Promise.all([
                    service.send(chat.conversation.id, actor, input),
                    peer.send(chat.conversation.id, actor, input),
                ]);
                assert.equal(duplicate[0].message.id, duplicate[1].message.id);
                const replies = await Promise.all([
                    service.send(chat.conversation.id, actor, {
                        clientMessageId: randomUUID(),
                        content: 'Next',
                    }),
                    peer.send(chat.conversation.id, actor, {
                        clientMessageId: randomUUID(),
                        content: 'Another',
                    }),
                ]);
                assert.deepEqual(replies.map((row) => row.message.sequence).sort(), [2, 3]);
                assert.equal(
                    (
                        await database.conversation.findUniqueOrThrow({
                            where: { id: chat.conversation.id },
                        })
                    ).messageCount,
                    3,
                );
            },
        );
        await context.test(
            'closed conversations reject new messages while allowing exact replay and private transcript reads',
            async () => {
                const chat = await create();
                const id = chat.conversation.id;
                const input = { clientMessageId: randomUUID(), content: 'Before closing' };
                await request(`/conversations/${id}/messages`, chat.accessToken, input);
                assert.equal(
                    (await request(`/staff/conversations/${id}/close`, tokens[0], {})).status,
                    200,
                );
                assert.equal(
                    (
                        await request(`/conversations/${id}/messages`, chat.accessToken, {
                            clientMessageId: randomUUID(),
                            content: 'After closing',
                        })
                    ).status,
                    409,
                );
                assert.equal(
                    (await request(`/conversations/${id}/messages`, chat.accessToken, input))
                        .status,
                    200,
                );
                const read = (
                    await (await request(`/conversations/${id}/messages`, chat.accessToken)).json()
                ).data;
                assert.equal(read.canReply, false);
                assert.equal(read.messages.length, 1);
                assert.equal(read.conversation.status, 'CLOSED');
            },
        );
        await context.test(
            'message pagination is bounded and expiry and current staff status are enforced',
            async () => {
                const chat = await create();
                const id = chat.conversation.id;
                const actor = { kind: 'GUEST' as const, token: chat.accessToken };
                for (let index = 0; index < 51; index++)
                    await service.send(id, actor, {
                        clientMessageId: randomUUID(),
                        content: `Message ${index}`,
                    });
                const page = await service.read(id, actor, 0);
                assert.equal(page.messages.length, 50);
                assert.equal(page.nextSequence, 50);
                assert.equal(page.hasMore, true);
                const last = await service.read(id, actor, 50);
                assert.equal(last.messages.length, 1);
                assert.equal(last.hasMore, false);
                await database.$executeRaw`UPDATE conversations SET created_at=clock_timestamp()-INTERVAL '2 days',expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=${id}::uuid`;
                assert.equal(
                    (await request(`/conversations/${id}/messages`, chat.accessToken)).status,
                    401,
                );
                const history = (
                    await (await request(`/staff/conversations/${id}/messages`, tokens[0])).json()
                ).data;
                assert.equal(history.canReply, false);
                await database.staffUser.update({
                    where: { id: receptionist.id },
                    data: { isActive: false },
                });
                assert.equal((await request('/staff/conversations', tokens[1])).status, 401);
            },
        );
        await context.test(
            'the final message slot is allocated once across independent clients',
            async () => {
                const chat = await create();
                const id = chat.conversation.id;
                await database.$executeRaw`INSERT INTO chat_messages(id,conversation_id,sequence,client_message_id,sender,content)
                SELECT gen_random_uuid(),${id}::uuid,n,gen_random_uuid(),'GUEST'::chat_sender,'Fictional history' FROM generate_series(1,199) n`;
                await database.conversation.update({ where: { id }, data: { messageCount: 199 } });
                const actor = { kind: 'GUEST' as const, token: chat.accessToken };
                const results = await Promise.allSettled([
                    service.send(id, actor, {
                        clientMessageId: randomUUID(),
                        content: 'Final slot',
                    }),
                    createConversationService(other).send(id, actor, {
                        clientMessageId: randomUUID(),
                        content: 'Competing slot',
                    }),
                ]);
                assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
                assert.equal(
                    await database.chatMessage.count({ where: { conversationId: id } }),
                    200,
                );
                assert.equal(
                    (await database.conversation.findUniqueOrThrow({ where: { id } })).messageCount,
                    200,
                );
                assert.equal((await service.read(id, actor, 150)).canReply, false);
            },
        );
        await context.test(
            'guest expiry is rechecked after waiting for a conversation row lock',
            async () => {
                const chat = await create();
                const id = chat.conversation.id;
                let release = () => {};
                let locked = () => {};
                const gate = new Promise<void>((resolve) => {
                    release = resolve;
                });
                const acquired = new Promise<void>((resolve) => {
                    locked = resolve;
                });
                const held = other.$transaction(async (tx) => {
                    await tx.$queryRaw`SELECT id FROM conversations WHERE id=${id}::uuid FOR UPDATE`;
                    locked();
                    await gate;
                    await tx.$executeRaw`UPDATE conversations SET created_at=clock_timestamp()-INTERVAL '2 days',expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=${id}::uuid`;
                });
                await acquired;
                const pending = assert.rejects(
                    service.send(
                        id,
                        { kind: 'GUEST', token: chat.accessToken },
                        { clientMessageId: randomUUID(), content: 'Must not be saved' },
                    ),
                    { code: 'CHAT_ACCESS_DENIED' },
                );
                await new Promise((resolve) => setTimeout(resolve, 60));
                release();
                await held;
                await pending;
                assert.equal(
                    await database.chatMessage.count({ where: { conversationId: id } }),
                    0,
                );
            },
        );
        await context.test(
            'staff inbox pagination handles equal timestamps without skipping or duplicating conversations',
            async () => {
                const ids: string[] = [];
                for (let index = 0; index < 31; index++) {
                    const chat = await service.create(`Paged guest ${index}`);
                    ids.push(chat.conversation.id);
                    await service.send(
                        chat.conversation.id,
                        { kind: 'GUEST', token: chat.accessToken },
                        { clientMessageId: randomUUID(), content: 'Paging fixture' },
                    );
                }
                const where = { id: { in: ids } };
                const { _max } = await database.conversation.aggregate({
                    where,
                    _max: { updatedAt: true },
                });
                assert.ok(_max.updatedAt);
                await database.conversation.updateMany({
                    where,
                    data: { updatedAt: _max.updatedAt },
                });
                const first = (
                    await (await request('/staff/conversations?status=OPEN', tokens[0])).json()
                ).data;
                assert.equal(first.conversations.length, 30);
                assert.equal(first.hasMore, true);
                assert.ok(first.nextCursor);
                const next = (
                    await (
                        await request(
                            '/staff/conversations?status=OPEN&cursor=' +
                                encodeURIComponent(first.nextCursor),
                            tokens[0],
                        )
                    ).json()
                ).data;
                const all = [...first.conversations, ...next.conversations].map(
                    (row: { id: string }) => row.id,
                );
                assert.equal(new Set(all).size, all.length);
                assert.ok(ids.every((id) => all.includes(id)));
                assert.equal(next.hasMore, false);
                assert.equal(next.nextCursor, null);
                assert.equal(
                    (await request('/staff/conversations?cursor=invalid', tokens[0])).status,
                    422,
                );
            },
        );
        await context.test(
            'chat activity remains monotonic across database wall-clock adjustments',
            async () => {
                const chat = await create();
                const id = chat.conversation.id;
                await database.$executeRaw`UPDATE conversations SET created_at=clock_timestamp()+INTERVAL '2 seconds',updated_at=clock_timestamp()+INTERVAL '2 seconds' WHERE id=${id}::uuid`;
                const before = await database.conversation.findUniqueOrThrow({ where: { id } });
                await service.send(
                    id,
                    { kind: 'GUEST', token: chat.accessToken },
                    { clientMessageId: randomUUID(), content: 'Clock-adjustment fixture' },
                );
                const after = await database.conversation.findUniqueOrThrow({ where: { id } });
                assert.ok(after.updatedAt >= before.updatedAt);
                await service.close(id, { kind: 'GUEST', token: chat.accessToken });
                assert.equal(
                    (await database.conversation.findUniqueOrThrow({ where: { id } })).status,
                    'CLOSED',
                );
            },
        );
        await context.test(
            'message append rollback leaves no partial message or advanced sequence',
            async () => {
                const chat = await create();
                await database.$executeRawUnsafe(
                    `CREATE FUNCTION fail_chat_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Test-only failure'; END $$`,
                );
                await database.$executeRawUnsafe(
                    'CREATE TRIGGER fail_chat_update BEFORE UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION fail_chat_update()',
                );
                try {
                    await assert.rejects(
                        service.send(
                            chat.conversation.id,
                            { kind: 'GUEST', token: chat.accessToken },
                            { clientMessageId: randomUUID(), content: 'Rollback fixture' },
                        ),
                    );
                    assert.equal(
                        await database.chatMessage.count({
                            where: { conversationId: chat.conversation.id },
                        }),
                        0,
                    );
                    assert.equal(
                        (
                            await database.conversation.findUniqueOrThrow({
                                where: { id: chat.conversation.id },
                            })
                        ).messageCount,
                        0,
                    );
                } finally {
                    await database.$executeRawUnsafe(
                        'DROP TRIGGER fail_chat_update ON conversations',
                    );
                    await database.$executeRawUnsafe('DROP FUNCTION fail_chat_update()');
                }
            },
        );
    } finally {
        await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
        );
        await other.$disconnect();
    }
}
