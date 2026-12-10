import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createGuestChatClient,
    parseConversationRead,
    parseConversation,
    staffConversationsApi,
    ChatError,
    chatMessageWasRejected,
    pendingMessageDelivered,
} from '../src/services/conversations.ts';
const id = '4f396475-b31d-4f4c-b56f-9a45ef942213';
const messageId = '704e7df3-df3d-4615-9675-784d6b3f5fe8';
const token = 'hc1_' + 'A'.repeat(43);
const conversation = {
    id,
    displayName: 'Fictional Guest',
    status: 'OPEN',
    messageCount: 1,
    createdAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T00:00:01Z',
    expiresAt: '2026-12-11T00:00:00Z',
};
const message = {
    id: messageId,
    sequence: 1,
    clientMessageId: messageId,
    sender: 'GUEST',
    content: 'Hello',
    createdAt: '2026-12-10T00:00:01Z',
};
const read = { conversation, messages: [message], nextSequence: 1, hasMore: false, canReply: true };
test('guest chat keeps credentials in its closure and uses header-only private transport', async () => {
    const original = globalThis.fetch;
    const calls = [];
    try {
        globalThis.fetch = async (url, options) => {
            calls.push({ url, ...options });
            return Response.json({
                data:
                    url === '/api/v1/conversations'
                        ? { conversation: { ...conversation, messageCount: 0 }, accessToken: token }
                        : read,
            });
        };
        const client = createGuestChatClient();
        const started = await client.start('Fictional Guest');
        assert.equal('accessToken' in started, false);
        const result = await client.read(0);
        assert.equal(result.messages[0].content, 'Hello');
        assert.equal(calls[1].headers.Authorization, 'Bearer ' + token);
        assert.equal(calls[1].credentials, 'omit');
        assert.equal(calls[1].cache, 'no-store');
        assert.equal(calls[1].referrerPolicy, 'no-referrer');
        assert.ok(!calls[1].url.includes(token));
        client.reset();
        await assert.rejects(client.read(0), { status: 401 });
    } finally {
        globalThis.fetch = original;
    }
});
test('reset during conversation creation cannot restore a forgotten credential', async () => {
    const original = globalThis.fetch;
    let complete;
    try {
        globalThis.fetch = () =>
            new Promise((resolve) => {
                complete = resolve;
            });
        const client = createGuestChatClient();
        const creating = client.start('Guest');
        client.reset();
        complete(Response.json({ data: { conversation, accessToken: token } }));
        await assert.rejects(creating, { code: 'CHAT_CHANGED' });
        await assert.rejects(client.read(0), { status: 401 });
    } finally {
        globalThis.fetch = original;
    }
});
test('transcript parsing rejects gaps and inconsistent cursors and projects known public fields', () => {
    const parsed = parseConversationRead(
        {
            ...read,
            conversation: { ...conversation, tokenHash: 'private' },
            messages: [{ ...message, staffUserId: 'private' }],
        },
        0,
    );
    assert.equal('tokenHash' in parsed.conversation, false);
    assert.equal('staffUserId' in parsed.messages[0], false);
    for (const change of [
        { nextSequence: 2 },
        { messages: [{ ...message, sequence: 2 }] },
        { hasMore: true },
        { conversation: { ...conversation, status: 'CLOSED' } },
        { messages: [{ ...message, content: '' }] },
    ])
        assert.throws(() => parseConversationRead({ ...read, ...change }, 0));
    assert.throws(() => parseConversation({ ...conversation, messageCount: 201 }));
});
test('retries retain message identity and do not accept another message as acknowledgement', async () => {
    const original = globalThis.fetch;
    const calls = [];
    try {
        let sends = 0;
        globalThis.fetch = async (url, options) => {
            if (url === '/api/v1/conversations')
                return Response.json({ data: { conversation, accessToken: token } });
            calls.push(options.body);
            sends++;
            if (sends === 1) throw new Error('Fictional timeout');
            return Response.json({ data: { message } });
        };
        const client = createGuestChatClient();
        await client.start('Guest');
        await assert.rejects(client.send(messageId, 'Hello'));
        assert.equal((await client.send(messageId, 'Hello')).clientMessageId, messageId);
        assert.equal(calls[0], calls[1]);
        await assert.rejects(client.send(messageId, 'Different content'), {
            code: 'INVALID_RESPONSE',
        });
    } finally {
        globalThis.fetch = original;
    }
});
test('malformed closure receipts do not claim that a conversation was closed', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async (url) =>
            Response.json({
                data:
                    url === '/api/v1/conversations'
                        ? { conversation, accessToken: token }
                        : { conversation },
            });
        const client = createGuestChatClient();
        await client.start('Guest');
        await assert.rejects(client.close(), { code: 'INVALID_RESPONSE' });
        await assert.rejects(staffConversationsApi.close('staff-access', id), {
            code: 'INVALID_RESPONSE',
        });
    } finally {
        globalThis.fetch = original;
    }
});
test('staff inbox cursors are encoded separately from private credentials', async () => {
    const original = globalThis.fetch;
    let call;
    const cursor = conversation.updatedAt.slice(0, -1) + '.000Z|' + id;
    try {
        globalThis.fetch = async (url, options) => {
            call = { url, ...options };
            return Response.json({
                data: { conversations: [conversation], hasMore: false, nextCursor: null },
            });
        };
        const result = await staffConversationsApi.list('private-staff', 'OPEN', cursor);
        const url = new URL(call.url, 'http://localhost');
        assert.equal(url.searchParams.get('cursor'), cursor);
        assert.equal(call.headers.Authorization, 'Bearer private-staff');
        assert.equal(result.nextCursor, null);
    } finally {
        globalThis.fetch = original;
    }
});
test('staff authorization errors preserve status even for unreadable proxy responses', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () => new Response('expired', { status: 401 });
        await assert.rejects(staffConversationsApi.list('expired', 'OPEN'), { status: 401 });
    } finally {
        globalThis.fetch = original;
    }
});
test('uncertain sends retain identity until an authoritative transcript acknowledges the same author and content', () => {
    const pending = { id: messageId, content: 'Hello' };
    assert.equal(chatMessageWasRejected(new ChatError(0, 'NETWORK_ERROR', 'Uncertain')), false);
    assert.equal(chatMessageWasRejected(new ChatError(429, 'RATE_LIMITED', 'Wait')), false);
    assert.equal(chatMessageWasRejected(new ChatError(409, 'CHAT_CLOSED', 'Closed')), true);
    assert.equal(pendingMessageDelivered([message], pending, 'GUEST'), true);
    assert.equal(
        pendingMessageDelivered([{ ...message, sender: 'STAFF' }], pending, 'GUEST'),
        false,
    );
    assert.equal(
        pendingMessageDelivered([{ ...message, content: 'Different' }], pending, 'GUEST'),
        false,
    );
});
