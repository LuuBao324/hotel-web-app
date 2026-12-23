import { reactive } from 'vue';
import {
    ChatError,
    chatMessageWasRejected,
    createGuestChatClient,
    pendingMessageDelivered,
    type ChatMessage,
    type Conversation,
} from '../services/conversations.ts';

interface GuestChatState {
    open: boolean;
    name: string;
    draft: string;
    conversation: Conversation | null;
    messages: ChatMessage[];
    pending: { id: string; content: string } | null;
    unread: number;
    starting: boolean;
    sending: boolean;
    reading: boolean;
    closing: boolean;
    canReply: boolean;
    accessExpired: boolean;
    error: string;
    syncError: string;
}

type GuestHttpClient = Pick<
    ReturnType<typeof createGuestChatClient>,
    'start' | 'read' | 'send' | 'close' | 'reset'
>;
export function useGuestChatSession(client: GuestHttpClient = createGuestChatClient()) {
    const state = reactive<GuestChatState>({
        open: false,
        name: '',
        draft: '',
        conversation: null,
        messages: [],
        pending: null,
        unread: 0,
        starting: false,
        sending: false,
        reading: false,
        closing: false,
        canReply: true,
        accessExpired: false,
        error: '',
        syncError: '',
    });
    let disposed = false;
    let revision = 0;
    // A send acknowledgement may arrive ahead of unread staff messages. Only a
    // contiguous transcript page can advance this cursor; visible messages cannot.
    let cursor = 0;
    let reading: Promise<void> | null = null;

    function merge(messages: ChatMessage[]) {
        for (const message of messages) {
            if (state.messages.some((existing) => existing.id === message.id)) continue;
            state.messages.push(message);
            if (!state.open && message.sender !== 'GUEST') state.unread++;
        }
        state.messages.sort((left, right) => left.sequence - right.sequence);
    }
    function failure(value: unknown): string {
        if (value instanceof ChatError && value.status === 401) {
            state.accessExpired = true;
            state.canReply = false;
        }
        return value instanceof Error ? value.message : 'Chat is unavailable. Please try again.';
    }
    function acknowledgePending(messages: ChatMessage[]) {
        if (pendingMessageDelivered(messages, state.pending, 'GUEST')) {
            state.pending = null;
            state.draft = '';
            state.error = '';
        }
    }
    function show() {
        state.open = true;
        state.unread = 0;
    }
    function minimize() {
        state.open = false;
    }
    function sync(): Promise<void> {
        if (reading) return reading;
        if (
            disposed ||
            !state.conversation ||
            state.accessExpired ||
            state.starting ||
            state.sending ||
            state.closing
        )
            return Promise.resolve();
        const version = revision;
        state.reading = true;
        reading = (async () => {
            try {
                for (let page = 0; page < 4; page++) {
                    const result = await client.read(cursor);
                    if (disposed || version !== revision) return;
                    state.conversation = result.conversation;
                    state.canReply = result.canReply;
                    merge(result.messages);
                    cursor = result.nextSequence;
                    acknowledgePending(result.messages);
                    if (!result.hasMore) break;
                }
                state.syncError = '';
            } catch (value) {
                if (!disposed && version === revision) state.syncError = failure(value);
            } finally {
                if (!disposed && version === revision) state.reading = false;
                reading = null;
            }
        })();
        return reading;
    }
    async function start(another = false) {
        if (disposed || state.starting || state.sending || state.closing) return;
        if (
            state.conversation &&
            !(
                another &&
                (state.conversation.status === 'CLOSED' || state.accessExpired || !state.canReply)
            )
        )
            return;
        const version = revision;
        state.starting = true;
        state.error = '';
        try {
            await reading;
            if (disposed || version !== revision) return;
            const conversation = await client.start(state.name.trim() || 'Guest');
            if (disposed || version !== revision) return;
            revision++;
            cursor = 0;
            state.conversation = conversation;
            state.messages = [];
            state.pending = null;
            state.draft = '';
            state.unread = 0;
            state.canReply = true;
            state.accessExpired = false;
            state.syncError = '';
        } catch (value) {
            if (!disposed && version === revision) state.error = failure(value);
        } finally {
            if (!disposed) state.starting = false;
        }
    }
    async function send() {
        if (
            disposed ||
            state.sending ||
            state.starting ||
            state.closing ||
            !state.conversation ||
            !state.canReply ||
            state.accessExpired
        )
            return;
        if (!state.pending) {
            const content = state.draft.trim();
            if (!content || content.length > 2000) return;
            state.pending = { id: crypto.randomUUID(), content };
        }
        const pending = state.pending;
        const version = revision;
        state.sending = true;
        state.error = '';
        try {
            await reading;
            if (
                disposed ||
                version !== revision ||
                state.accessExpired ||
                !state.canReply ||
                !state.pending
            )
                return;
            const message = await client.send(pending.id, pending.content);
            if (disposed || version !== revision) return;
            merge([message]);
            acknowledgePending([message]);
        } catch (value) {
            if (!disposed && version === revision) {
                if (chatMessageWasRejected(value)) state.pending = null;
                if (
                    value instanceof ChatError &&
                    ['CHAT_CLOSED', 'CHAT_MESSAGE_LIMIT'].includes(value.code)
                )
                    state.canReply = false;
                state.error = failure(value);
            }
        } finally {
            if (!disposed && version === revision) state.sending = false;
        }
        if (!disposed && version === revision) await sync();
    }
    async function startWithMessage(input: string) {
        const content = input.trim();
        if (!content || content.length > 2000 || state.starting || state.conversation) return false;
        await start();
        if (disposed || !state.conversation) return false;
        state.draft = content;
        await send();
        return true;
    }

    async function end() {
        if (
            disposed ||
            !state.conversation ||
            state.sending ||
            state.starting ||
            state.closing ||
            state.pending ||
            state.accessExpired
        )
            return;
        const version = revision;
        state.closing = true;
        state.error = '';
        try {
            await reading;
            if (disposed || version !== revision || state.accessExpired) return;
            const conversation = await client.close();
            if (disposed || version !== revision) return;
            state.conversation = conversation;
            state.canReply = false;
        } catch (value) {
            if (!disposed && version === revision) state.error = failure(value);
        } finally {
            if (!disposed && version === revision) state.closing = false;
        }
        if (!disposed && version === revision) await sync();
    }
    function dispose() {
        disposed = true;
        revision++;
        client.reset();
        state.conversation = null;
        state.messages = [];
        state.pending = null;
        state.draft = '';
    }
    return { state, show, minimize, sync, start, startWithMessage, send, end, dispose };
}
