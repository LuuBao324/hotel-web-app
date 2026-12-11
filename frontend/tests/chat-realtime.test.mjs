import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createChatRealtime,
    createChatUpdateQueue,
    validConversationNotice,
    validTypingNotice,
    createTypingPulse,
} from '../src/services/chat-realtime.ts';

function transport() {
    const handlers = new Map();
    let options;
    const sentAuth = [];
    const sentEvents = [];
    const socket = {
        connected: true,
        volatile: {
            emit(event, value) {
                sentEvents.push({ event, value });
            },
        },
        active: true,
        auth: {},
        on(event, handler) {
            handlers.set(event, handler);
        },
        connect() {
            options.auth((value) => sentAuth.push(value));
            return socket;
        },
        disconnect() {
            return socket;
        },
        removeAllListeners() {
            handlers.clear();
        },
    };
    return {
        socket,
        sentAuth,
        sentEvents,
        make(value) {
            options = value;
            return socket;
        },
        emit(event, value) {
            handlers.get(event)?.(value);
        },
        get options() {
            return options;
        },
    };
}

test('ready reconciliation and validated updates use handshake credentials without a query token', async () => {
    const fake = transport();
    const changed = [];
    const statuses = [];
    const id = '4f396475-b31d-4f4c-b56f-9a45ef942213';
    const stop = createChatRealtime(
        async () => ({ kind: 'GUEST', conversationId: id, token: 'private' }),
        (value) => changed.push(value),
        (value) => statuses.push(value),
        fake.make,
    );
    await Promise.resolve();
    assert.equal(fake.options.autoConnect, false);
    assert.equal(fake.options.query, undefined);
    assert.deepEqual(fake.options.transports, ['polling', 'websocket']);
    assert.equal(fake.options.tryAllTransports, true);
    assert.equal(fake.sentAuth[0].token, 'private');
    fake.emit('chat:ready');
    fake.emit('conversation:updated', { conversationId: 'invalid' });
    fake.emit('conversation:updated', { conversationId: id });
    assert.deepEqual(changed, [undefined, id]);
    assert.equal(statuses.at(-1), 'connected');
    stop.stop();
    fake.emit('chat:ready');
    assert.equal(changed.length, 2);
    assert.deepEqual(fake.socket.auth, {});
    assert.equal(validConversationNotice(null), false);
});

test('connection failures distinguish denied access, throttling and unavailable transport', () => {
    const fake = transport();
    const statuses = [];
    const control = createChatRealtime(
        async () => ({ kind: 'STAFF', token: 'private' }),
        () => {},
        (value) => statuses.push(value),
        fake.make,
    );
    fake.emit('connect_error', new Error('CHAT_ACCESS_DENIED'));
    assert.equal(statuses.at(-1), 'denied');
    fake.emit('connect_error', new Error('CHAT_RATE_LIMITED'));
    assert.equal(statuses.at(-1), 'throttled');
    fake.emit('connect_error', new Error('websocket error'));
    assert.equal(statuses.at(-1), 'fallback');
    fake.emit('chat:ready');
    assert.equal(statuses.at(-1), 'connected');
    control.stop();
});

test('typing emits metadata only while connected and rejects forged incoming sender shapes', () => {
    const fake = transport();
    const notices = [];
    const id = '4f396475-b31d-4f4c-b56f-9a45ef942213';
    const control = createChatRealtime(
        async () => ({ kind: 'STAFF', token: 'private' }),
        () => {},
        () => {},
        fake.make,
        (notice) => notices.push(notice),
    );
    control.typing(id, true);
    assert.deepEqual(fake.sentEvents, [
        { event: 'typing:update', value: { conversationId: id, typing: true } },
    ]);
    fake.socket.connected = false;
    control.typing(id, true);
    assert.equal(fake.sentEvents.length, 1);
    fake.emit('conversation:typing', { conversationId: id, sender: 'ADMIN', typing: true });
    assert.deepEqual(notices, []);
    assert.equal(validTypingNotice({ conversationId: id, sender: {}, typing: true }), false);
    control.stop();
});

test('received typing expires without a stop packet and clears immediately on disconnect', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const fake = transport();
    const notices = [];
    const notice = {
        conversationId: '4f396475-b31d-4f4c-b56f-9a45ef942213',
        sender: 'STAFF',
        typing: true,
    };
    const control = createChatRealtime(
        async () => ({ kind: 'STAFF', token: 'private' }),
        () => {},
        () => {},
        fake.make,
        (value) => notices.push(value),
    );
    fake.emit('conversation:typing', notice);
    context.mock.timers.tick(4500);
    assert.equal(notices.at(-1).typing, false);
    fake.emit('conversation:typing', notice);
    fake.emit('disconnect', 'transport close');
    assert.equal(notices.at(-1).typing, false);
    control.stop();
});

test('draft pulses renew without keystrokes until cleared or explicitly stopped', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 });
    const sent = [];
    const pulse = createTypingPulse((value) => sent.push(value));
    pulse.input(true);
    context.mock.timers.tick(500);
    pulse.input(true);
    assert.deepEqual(sent, [true]);
    context.mock.timers.tick(1000);
    pulse.input(true);
    assert.deepEqual(sent, [true, true]);
    context.mock.timers.tick(1500);
    assert.deepEqual(sent, [true, true, true]);
    context.mock.timers.tick(1500);
    assert.deepEqual(sent, [true, true, true, true]);
    pulse.input(false);
    assert.deepEqual(sent.slice(-2), [true, false]);
    const afterClear = sent.length;
    context.mock.timers.tick(6000);
    assert.equal(sent.length, afterClear);
    pulse.input(true);
    pulse.stop();
    const afterStop = sent.length;
    context.mock.timers.tick(5000);
    assert.equal(sent.length, afterStop);
    assert.deepEqual(sent.slice(-2), [true, false]);
});

test('disposal during credential acquisition cannot open a stale socket', async () => {
    const fake = transport();
    let finish;
    const stop = createChatRealtime(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
        () => {},
        () => {},
        fake.make,
    );
    stop.stop();
    finish({ kind: 'STAFF', token: 'private' });
    await Promise.resolve();
    assert.deepEqual(fake.sentAuth, []);
});

test('a server disconnect obtains fresh credentials rather than reusing the expired JWT', async () => {
    const fake = transport();
    let count = 0;
    let renewed;
    const refreshed = new Promise((resolve) => {
        renewed = resolve;
    });
    const stop = createChatRealtime(
        async () => {
            count++;
            if (count === 2) renewed();
            return { kind: 'STAFF', token: `token-${count}` };
        },
        () => {},
        () => {},
        fake.make,
    );
    try {
        await Promise.resolve();
        fake.emit('disconnect', 'io server disconnect');
        await Promise.race([
            refreshed,
            new Promise((_, reject) => {
                const deadline = setTimeout(
                    () => reject(new Error('Reconnect did not obtain credentials')),
                    3000,
                );
                deadline.unref();
            }),
        ]);
        await Promise.resolve();
        assert.equal(fake.sentAuth.at(-1).token, 'token-2');
    } finally {
        stop.stop();
    }
});

test('hints arriving during writes or in-flight reads are coalesced and drained after resume', async () => {
    let busy = true;
    const completions = [];
    let runs = 0;
    const queue = createChatUpdateQueue(
        () => {
            runs++;
            return new Promise((resolve) => completions.push(resolve));
        },
        () => busy,
    );
    queue.request();
    queue.request();
    assert.equal(runs, 0);
    busy = false;
    queue.resume();
    assert.equal(runs, 1);
    queue.request();
    queue.request();
    completions.shift()();
    await Promise.resolve();
    assert.equal(runs, 2);
    queue.stop();
    completions.shift()();
    await Promise.resolve();
    queue.request();
    queue.resume();
    assert.equal(runs, 2);
});
