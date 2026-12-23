import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useGuestChatSession } from '../src/composables/useGuestChatSession.ts';
import { ChatError } from '../src/services/conversations.ts';

function fixture() {
    const messages = [];
    const calls = { starts: 0, reads: [], sends: [], resets: 0, closes: 0 };
    let closed = false;
    let rejectReads = false;
    let loseSendResponse = false;
    const conversation = () => ({
        id: '4f396475-b31d-4f4c-b56f-9a45ef942213',
        displayName: 'Fictional Guest',
        status: closed ? 'CLOSED' : 'OPEN',
        messageCount: messages.length,
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:01Z',
        expiresAt: '2026-12-11T00:00:00Z',
    });
    function append(sender, content, clientMessageId = crypto.randomUUID()) {
        const message = {
            id: crypto.randomUUID(),
            clientMessageId,
            sender,
            content,
            sequence: messages.length + 1,
            createdAt: '2026-12-10T00:00:01Z',
        };
        messages.push(message);
        return message;
    }
    const client = {
        async start() {
            calls.starts++;
            return conversation();
        },
        async read(after) {
            calls.reads.push(after);
            if (rejectReads) throw new ChatError(0, 'NETWORK_ERROR', 'Offline');
            return {
                conversation: conversation(),
                messages: messages.filter((message) => message.sequence > after),
                nextSequence: messages.length,
                hasMore: false,
                canReply: !closed,
            };
        },
        async send(id, content) {
            calls.sends.push({ id, content });
            const message =
                messages.find((message) => message.clientMessageId === id) ??
                append('GUEST', content, id);
            if (loseSendResponse) throw new ChatError(0, 'NETWORK_ERROR', 'Acknowledgement lost');
            return message;
        },
        async close() {
            calls.closes++;
            closed = true;
            return conversation();
        },
        reset() {
            calls.resets++;
        },
    };
    const chat = useGuestChatSession(client);
    return {
        chat,
        client,
        calls,
        append,
        conversation,
        offline(value) {
            rejectReads = value;
        },
        loseResponse(value) {
            loseSendResponse = value;
        },
    };
}

test('the first submission starts one conversation and sends the original message once', async () => {
    const { chat, calls } = fixture();
    chat.state.draft = '  Is late arrival possible?  ';
    assert.equal(await chat.startWithMessage('  '), false);
    assert.equal(calls.starts, 0);
    const first = chat.startWithMessage(chat.state.draft);
    assert.equal(await chat.startWithMessage(chat.state.draft), false);
    assert.equal(await first, true);
    assert.equal(calls.starts, 1);
    assert.equal(calls.sends.length, 1);
    assert.equal(chat.state.messages[0].content, 'Is late arrival possible?');
    assert.equal(chat.state.draft, '');
});
test('the first draft remains available if starting the conversation fails', async () => {
    const { chat, client, calls } = fixture();
    client.start = async () => {
        throw new ChatError(0, 'NETWORK_ERROR', 'Offline');
    };
    chat.state.draft = 'Please keep this question';
    assert.equal(await chat.startWithMessage(chat.state.draft), false);
    assert.equal(chat.state.conversation, null);
    assert.equal(chat.state.draft, 'Please keep this question');
    assert.equal(calls.sends.length, 0);
});

test('sending repeatedly retains both sides; minimizing and reopening keep the transcript and draft', async () => {
    const { chat, append, calls } = fixture();
    chat.show();
    await chat.start();
    chat.state.draft = 'Hello, what time is check-in?';
    await chat.send();
    append('STAFF', 'We can help with your arrival.');
    await chat.sync();
    chat.state.draft = 'Thank you';
    await chat.send();
    chat.state.draft = 'An unfinished question';
    const id = chat.state.conversation.id;
    chat.minimize();
    chat.show();
    assert.equal(chat.state.conversation.id, id);
    assert.deepEqual(
        chat.state.messages.map((message) => message.sender),
        ['GUEST', 'STAFF', 'GUEST'],
    );
    assert.equal(chat.state.draft, 'An unfinished question');
    assert.equal(calls.resets, 0);
    assert.equal(calls.closes, 0);
});

test('staff replies arrive while minimized and count as unread exactly once', async () => {
    const { chat, append } = fixture();
    await chat.start();
    append('STAFF', 'Hello from reception');
    await chat.sync();
    await chat.sync();
    assert.equal(chat.state.unread, 1);
    assert.equal(chat.state.messages.length, 1);
    chat.show();
    assert.equal(chat.state.unread, 0);
    append('STAFF', 'Can we help with a room?');
    await chat.sync();
    assert.equal(chat.state.unread, 0);
    assert.equal(chat.state.messages.length, 2);
});

test('a send acknowledgement ahead of the transcript cannot skip intervening staff replies', async () => {
    const { chat, append, calls } = fixture();
    await chat.start();
    append('STAFF', 'First reply');
    append('STAFF', 'Second reply');
    chat.state.draft = 'My reply';
    await chat.send();
    assert.equal(calls.reads[0], 0);
    assert.deepEqual(
        chat.state.messages.map((message) => message.sequence),
        [1, 2, 3],
    );
    assert.deepEqual(
        chat.state.messages.map((message) => message.content),
        ['First reply', 'Second reply', 'My reply'],
    );
});

test('an acknowledged message stays visible even if transcript refresh fails', async () => {
    const { chat, offline } = fixture();
    await chat.start();
    offline(true);
    chat.state.draft = 'Please keep this message';
    await chat.send();
    assert.equal(chat.state.messages[0].content, 'Please keep this message');
    assert.equal(chat.state.pending, null);
    assert.equal(chat.state.draft, '');
    offline(false);
    await chat.sync();
    assert.equal(chat.state.messages.length, 1);
});

test('uncertain sends preserve content and message identity; transcript recovery never resends', async () => {
    const { chat, offline, loseResponse, calls } = fixture();
    await chat.start();
    offline(true);
    loseResponse(true);
    chat.state.draft = 'Will you receive this once?';
    await chat.send();
    const pending = { ...chat.state.pending };
    assert.equal(chat.state.draft, pending.content);
    assert.equal(chat.state.messages.length, 0);
    loseResponse(false);
    await chat.send();
    assert.deepEqual(calls.sends[0], calls.sends[1]);
    assert.equal(chat.state.messages.length, 1);
    assert.equal(chat.state.pending, null);
    offline(false);
    await chat.sync();
    assert.equal(chat.state.messages.length, 1);
    assert.equal(calls.sends.length, 2);
});

test('a later transcript can settle a lost acknowledgement without another send', async () => {
    const { chat, offline, loseResponse, calls } = fixture();
    await chat.start();
    offline(true);
    loseResponse(true);
    chat.state.draft = 'Can you see this?';
    await chat.send();
    offline(false);
    await chat.sync();
    assert.equal(chat.state.pending, null);
    assert.equal(chat.state.draft, '');
    assert.equal(chat.state.messages.length, 1);
    assert.equal(calls.sends.length, 1);
});

test('ending a conversation retains its transcript; expired access also keeps loaded history', async () => {
    const { chat, client, append, calls } = fixture();
    await chat.start();
    append('STAFF', 'We are here to help');
    await chat.sync();
    await chat.end();
    assert.equal(chat.state.conversation.status, 'CLOSED');
    assert.equal(chat.state.messages.length, 1);
    assert.equal(calls.resets, 0);
    client.read = async () => {
        throw new ChatError(401, 'CHAT_ACCESS_DENIED', 'Expired');
    };
    await chat.sync();
    assert.equal(chat.state.accessExpired, true);
    assert.equal(chat.state.messages.length, 1);
    assert.equal(chat.state.conversation.status, 'CLOSED');
});

test('background reading does not erase a draft and writes wait for the current transcript', async () => {
    const { chat, client } = fixture();
    await chat.start();
    const originalRead = client.read;
    let finish;
    client.read = () =>
        new Promise((resolve) => {
            finish = resolve;
        });
    const reading = chat.sync();
    chat.state.draft = 'Typed while a poll is in flight';
    const sending = chat.send();
    assert.equal(chat.state.draft, 'Typed while a poll is in flight');
    client.read = originalRead;
    finish({
        conversation: chat.state.conversation,
        messages: [],
        nextSequence: 0,
        hasMore: false,
        canReply: true,
    });
    await reading;
    await sending;
    assert.equal(chat.state.messages[0].content, 'Typed while a poll is in flight');
});

test('late close receipts cannot restore a disposed chat', async () => {
    const { chat, client, conversation } = fixture();
    await chat.start();
    let finish;
    client.close = () =>
        new Promise((resolve) => {
            finish = resolve;
        });
    const ending = chat.end();
    await Promise.resolve();
    chat.dispose();
    finish({ ...conversation(), status: 'CLOSED' });
    await ending;
    assert.equal(chat.state.conversation, null);
    assert.deepEqual(chat.state.messages, []);
});

test('a late transcript cannot restore disposed credentials or private messages', async () => {
    const { chat, client, conversation, append, calls } = fixture();
    await chat.start();
    const message = append('STAFF', 'A delayed reply');
    let finish;
    client.read = () =>
        new Promise((resolve) => {
            finish = resolve;
        });
    const reading = chat.sync();
    chat.dispose();
    finish({
        conversation: conversation(),
        messages: [message],
        nextSequence: 1,
        hasMore: false,
        canReply: true,
    });
    await reading;
    assert.equal(chat.state.conversation, null);
    assert.deepEqual(chat.state.messages, []);
    assert.equal(calls.resets, 1);
});

test('starting another conversation is explicit and a failed start retains the old transcript', async () => {
    const { chat, client, append } = fixture();
    await chat.start();
    append('STAFF', 'Your conversation is retained');
    await chat.sync();
    await chat.end();
    client.start = async () => {
        throw new ChatError(0, 'NETWORK_ERROR', 'Offline');
    };
    await chat.start(true);
    assert.equal(chat.state.conversation.status, 'CLOSED');
    assert.equal(chat.state.messages[0].content, 'Your conversation is retained');
    assert.equal(chat.state.error, 'Offline');
});
