<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { useStaffSession } from '../../stores/staff-session';
import {
    createChatRealtime,
    createChatUpdateQueue,
    createTypingPulse,
    chatConnectionLabel,
    type ChatConnection,
} from '../../services/chat-realtime';
import {
    chatCapability,
    staffConversationsApi,
    chatMessageWasRejected,
    pendingMessageDelivered,
    type Conversation,
    type ChatMessage,
} from '../../services/conversations';
const session = useStaffSession();
const router = useRouter();
const actorId = session.state.staff?.id;
const enabled = ref<boolean | null>(null);
const status = ref<'OPEN' | 'CLOSED'>('OPEN');
const conversations = ref<Conversation[]>([]);
const hasMore = ref(false);
const nextCursor = ref<string | null>(null);
const expanded = ref(false);
const selected = ref<Conversation | null>(null);
const messages = ref<ChatMessage[]>([]);
const history = ref<HTMLDivElement | null>(null);
const nearBottom = ref(true);
const newMessages = ref(false);
const showInbox = ref(true);
const inboxHeading = ref<HTMLHeadingElement | null>(null);
const threadHeading = ref<HTMLHeadingElement | null>(null);
const messageClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
});
const canReply = ref(false);
const draft = ref('');
const error = ref('');
const busy = ref(false);
const pending = ref<{ id: string; content: string } | null>(null);
let alive = true;
let version = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const connection = ref<ChatConnection>('connecting');
let realtime: ReturnType<typeof createChatRealtime> | undefined;
const typingGuests = ref<Record<string, boolean>>({});
const guestTyping = computed(() =>
    Boolean(selected.value && typingGuests.value[selected.value.id]),
);
function trackScroll() {
    const element = history.value;
    if (!element) return;
    nearBottom.value = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    if (nearBottom.value) newMessages.value = false;
}
async function scrollToLatest() {
    await nextTick();
    if (history.value) history.value.scrollTop = history.value.scrollHeight;
    newMessages.value = false;
    nearBottom.value = true;
}
async function backToInbox() {
    showInbox.value = true;
    typingPulse.stop();
    await nextTick();
    inboxHeading.value?.focus();
}
watch(
    () => [selected.value?.id, messages.value.length, guestTyping.value] as const,
    ([id, count], previous) => {
        if (!nearBottom.value && id === previous?.[0]) {
            if (count > (previous?.[1] ?? 0)) newMessages.value = true;
            return;
        }
        void scrollToLatest();
    },
);
const typingPulse = createTypingPulse((typing) => {
    if (selected.value) realtime?.typing(selected.value.id, typing);
});
function onDraftInput(event: Event) {
    if (event.target instanceof HTMLTextAreaElement)
        typingPulse.input(Boolean(event.target.value.trim()));
}
watch(canReply, (value) => {
    if (!value) typingPulse.stop();
});
let lastReconciliation = 0;
const updates = createChatUpdateQueue(
    () => refresh(),
    () => busy.value || !permitted() || !enabled.value,
);
watch(busy, () => updates.resume());
function reconcileVisible() {
    if (document.visibilityState !== 'visible') return;
    const interval = connection.value === 'connected' ? 60000 : 8000;
    if (Date.now() - lastReconciliation >= interval) {
        lastReconciliation = Date.now();
        updates.request();
    }
}
function onVisibility() {
    if (document.visibilityState === 'visible') {
        lastReconciliation = 0;
        reconcileVisible();
    }
}
function permitted() {
    return alive && session.authenticated && session.state.staff?.id === actorId;
}
function clear() {
    typingPulse.stop();
    typingGuests.value = {};
    version++;
    conversations.value = [];
    selected.value = null;
    messages.value = [];
    pending.value = null;
    draft.value = '';
    nextCursor.value = null;
    expanded.value = false;
}
watch(
    () => [session.state.status, session.state.staff?.id],
    () => {
        if (!permitted()) {
            realtime?.stop();
            clear();
            if (!session.busy) void router.replace({ name: 'staff-login' });
        }
    },
);
async function readThread(id: string, reset = false) {
    if (reset) {
        messages.value = [];
        draft.value = '';
        selected.value = null;
    }
    const current = version;
    for (let page = 0; page < 4; page++) {
        const result = await session.authorized((token) =>
            staffConversationsApi.read(token, id, messages.value.at(-1)?.sequence ?? 0),
        );
        if (!permitted() || current !== version) return;
        selected.value = result.conversation;
        canReply.value = result.canReply;
        messages.value.push(...result.messages);
        if (pendingMessageDelivered(result.messages, pending.value, 'STAFF')) {
            pending.value = null;
            draft.value = '';
            error.value = '';
        }
        if (!result.hasMore) break;
    }
}
async function refresh(reset = false) {
    if (busy.value || !permitted() || !enabled.value) return;
    const current = version;
    busy.value = true;
    try {
        if (reset) expanded.value = false;
        if (!expanded.value) {
            const result = await session.authorized((token) =>
                staffConversationsApi.list(token, status.value),
            );
            if (!permitted() || current !== version) return;
            conversations.value = result.conversations;
            hasMore.value = result.hasMore;
            nextCursor.value = result.nextCursor;
        }
        if (selected.value) await readThread(selected.value.id);
    } catch (failure) {
        if (permitted() && current === version)
            error.value =
                failure instanceof Error ? failure.message : 'The inbox could not be loaded.';
    } finally {
        if (alive) busy.value = false;
    }
}
async function loadOlder() {
    if (busy.value || !nextCursor.value || pending.value || !permitted()) return;
    const current = version;
    busy.value = true;
    error.value = '';
    try {
        const result = await session.authorized((token) =>
            staffConversationsApi.list(token, status.value, nextCursor.value ?? undefined),
        );
        if (!permitted() || current !== version) return;
        const known = new Set(conversations.value.map((row) => row.id));
        conversations.value.push(...result.conversations.filter((row) => !known.has(row.id)));
        nextCursor.value = result.nextCursor;
        hasMore.value = result.hasMore;
        expanded.value = true;
    } catch (failure) {
        if (permitted() && current === version)
            error.value =
                failure instanceof Error
                    ? failure.message
                    : 'Older conversations could not be loaded.';
    } finally {
        if (alive) busy.value = false;
    }
}
async function open(id: string) {
    if (busy.value || !permitted()) return;
    if (selected.value?.id === id) {
        showInbox.value = false;
        await nextTick();
        threadHeading.value?.focus();
        return;
    }
    if (pending.value) return;
    typingPulse.stop();
    busy.value = true;
    error.value = '';
    nearBottom.value = true;
    const current = ++version;
    try {
        await readThread(id, true);
        if (permitted() && current === version) {
            showInbox.value = false;
            await scrollToLatest();
            threadHeading.value?.focus();
        }
    } catch (failure) {
        if (permitted() && current === version)
            error.value =
                failure instanceof Error
                    ? failure.message
                    : 'The conversation could not be loaded.';
    } finally {
        if (alive) busy.value = false;
    }
}
async function send() {
    if (busy.value || !selected.value || !canReply.value || !permitted()) return;
    typingPulse.stop();
    if (!pending.value) {
        const content = draft.value.trim();
        if (!content) return;
        pending.value = { id: crypto.randomUUID(), content };
    }
    const message = pending.value;
    const id = selected.value.id;
    const current = version;
    busy.value = true;
    error.value = '';
    try {
        await session.authorized((token) =>
            staffConversationsApi.send(token, id, message.id, message.content),
        );
        if (!permitted() || current !== version) return;
        pending.value = null;
        draft.value = '';
        await readThread(id);
    } catch (failure) {
        if (permitted() && current === version) {
            if (chatMessageWasRejected(failure)) pending.value = null;
            error.value =
                failure instanceof Error ? failure.message : 'The reply could not be confirmed.';
        }
    } finally {
        if (alive) busy.value = false;
    }
}
async function close() {
    if (busy.value || !selected.value || pending.value || !permitted()) return;
    const id = selected.value.id;
    const current = version;
    busy.value = true;
    error.value = '';
    try {
        await session.authorized((token) => staffConversationsApi.close(token, id));
        if (permitted() && current === version) await readThread(id);
    } catch (failure) {
        if (permitted() && current === version)
            error.value =
                failure instanceof Error ? failure.message : 'Closure could not be confirmed.';
    } finally {
        if (alive) busy.value = false;
    }
}
async function changeFilter() {
    if (pending.value) return;
    showInbox.value = true;
    typingPulse.stop();
    conversations.value = [];
    hasMore.value = false;
    nextCursor.value = null;
    expanded.value = false;
    selected.value = null;
    messages.value = [];
    draft.value = '';
    version++;
    error.value = '';
    await refresh(true);
}
onMounted(async () => {
    enabled.value = await chatCapability();
    if (!alive) return;
    await refresh();
    if (!alive || !enabled.value || !permitted()) return;
    realtime = createChatRealtime(
        async () => {
            if (!permitted()) throw new Error('Staff session changed.');
            return session.authorized(async (token) => ({ kind: 'STAFF' as const, token }));
        },
        () => updates.request(),
        (value) => {
            connection.value = value;
        },
        undefined,
        (notice) => {
            if (notice.sender !== 'GUEST') return;
            if (notice.typing) typingGuests.value[notice.conversationId] = true;
            else delete typingGuests.value[notice.conversationId];
        },
    );
    timer = setInterval(reconcileVisible, 8000);
    document.addEventListener('visibilitychange', onVisibility);
});
onScopeDispose(() => {
    alive = false;
    clear();
    realtime?.stop();
    updates.stop();
    document.removeEventListener('visibilitychange', onVisibility);
    if (timer) clearInterval(timer);
});
</script>
<template>
    <StaffShell>
        <main
            id="main-content"
            class="staff-home page-width"
            :class="{ 'mobile-thread-active': selected && !showInbox }"
        >
            <header class="staff-welcome support-heading">
                <h1>Guest support</h1>
                <p>
                    {{
                        connection === 'connected'
                            ? 'Read and reply to guests who need the hotel team.'
                            : 'Connecting live updates. Messages are still checked automatically.'
                    }}
                </p>
            </header>
            <p v-if="enabled === null" role="status">Checking chat availability…</p>
            <p v-else-if="!enabled" class="staff-session-card">
                Hotel chat is not enabled for this deployment.
            </p>
            <template v-else>
                <div class="chat-inbox-toolbar">
                    <label for="chat-status"
                        >Conversations
                        <select
                            id="chat-status"
                            v-model="status"
                            :disabled="busy || Boolean(pending)"
                            @change="changeFilter"
                        >
                            <option value="OPEN">Open</option>
                            <option value="CLOSED">Closed</option>
                        </select></label
                    >
                    <p class="chat-connection-status" role="status">
                        {{ chatConnectionLabel(connection) }}
                    </p>
                    <button
                        class="text-link"
                        :disabled="busy"
                        @click="
                            error = '';
                            refresh(true);
                        "
                    >
                        Refresh inbox
                    </button>
                </div>
                <p v-if="error" class="chat-error" role="alert">{{ error }}</p>
                <div class="staff-chat-layout support-workspace">
                    <section class="chat-inbox support-inbox" aria-label="Guest conversations">
                        <h2 ref="inboxHeading" tabindex="-1">Inbox</h2>
                        <p v-if="!conversations.length" class="chat-disclosure">
                            No messages in this inbox yet.
                        </p>
                        <button
                            v-for="conversation in conversations"
                            :key="conversation.id"
                            class="chat-thread"
                            :class="{ 'chat-thread-selected': selected?.id === conversation.id }"
                            :aria-pressed="selected?.id === conversation.id"
                            :disabled="
                                busy || (Boolean(pending) && selected?.id !== conversation.id)
                            "
                            @click="open(conversation.id)"
                        >
                            <strong>{{ conversation.displayName }}</strong><span
                                >{{ conversation.messageCount }} messages ·
                                {{ conversation.status.toLowerCase() }}</span
                            >
                        </button>
                        <button
                            v-if="hasMore"
                            class="text-link chat-end"
                            :disabled="busy || Boolean(pending)"
                            @click="loadOlder"
                        >
                            Load older conversations
                        </button>
                        <p v-if="expanded" class="chat-disclosure">
                            Older history is loaded. Refresh the inbox to restore latest activity
                            order.
                        </p>
                    </section>
                    <section
                        class="staff-chat-thread"
                        :class="{ 'is-empty': !selected }"
                        aria-label="Selected conversation"
                    >
                        <template v-if="selected">
                            <header>
                                <button
                                    type="button"
                                    class="button button-outline mobile-inbox-back"
                                    :disabled="Boolean(pending)"
                                    @click="backToInbox"
                                >
                                    Inbox
                                </button>
                                <h2 ref="threadHeading" tabindex="-1">
                                    {{ selected.displayName }}
                                </h2>
                                <span class="support-state">{{
                                    selected.status === 'OPEN' ? 'Open' : 'Closed'
                                }}</span>
                            </header>
                            <p class="chat-disclosure">
                                Verify the guest's booking before discussing reservation details.
                            </p>
                            <div
                                ref="history"
                                class="chat-history"
                                role="log"
                                aria-live="polite"
                                aria-label="Messages"
                                tabindex="0"
                                aria-relevant="additions"
                                @scroll="trackScroll"
                            >
                                <article
                                    v-for="message in messages"
                                    :key="message.id"
                                    class="chat-bubble"
                                    :class="{ 'chat-bubble-own': message.sender === 'STAFF' }"
                                >
                                    <strong>{{
                                        message.sender === 'GUEST'
                                            ? selected.displayName
                                            : message.sender === 'STAFF'
                                              ? 'Hotel team'
                                              : 'Assistant'
                                    }}</strong>
                                    <p>{{ message.content }}</p>
                                    <time :datetime="message.createdAt">{{
                                        messageClock.format(new Date(message.createdAt))
                                    }}</time>
                                </article>
                                <p v-if="guestTyping && canReply" class="chat-typing" role="status">
                                    <span class="chat-typing-dots" aria-hidden="true"
                                        ><i></i><i></i><i></i
                                    ></span>
                                    <span class="sr-only">Composing a message…</span>
                                </p>
                            </div>
                            <button
                                v-if="newMessages"
                                type="button"
                                class="chat-new-messages"
                                @click="scrollToLatest"
                            >
                                New messages
                            </button>
                            <form v-if="canReply" class="chat-composer" @submit.prevent="send">
                                <label class="sr-only" for="staff-chat-reply">Reply to guest</label
                                ><textarea
                                    id="staff-chat-reply"
                                    v-model="draft"
                                    maxlength="2000"
                                    rows="3"
                                    :disabled="busy || Boolean(pending)"
                                    required
                                    placeholder="Write a thoughtful reply…"
                                    @input="onDraftInput"
                                ></textarea
                                ><button
                                    class="button button-dark"
                                    :disabled="busy || (!pending && !draft.trim())"
                                >
                                    {{ pending ? 'Retry reply' : 'Send reply' }}
                                </button>
                            </form>
                            <p v-else class="chat-disclosure">
                                This transcript is read-only: closed, expired or at its message
                                limit.
                            </p>
                            <button
                                v-if="selected.status === 'OPEN'"
                                class="text-link chat-end"
                                :disabled="busy || Boolean(pending)"
                                @click="close"
                            >
                                Close conversation
                            </button>
                        </template>
                        <div v-else class="chat-selection-empty">
                            <h2>Select a conversation</h2>
                            <p>
                                Choose a conversation from the inbox to read its messages and reply.
                            </p>
                        </div>
                    </section>
                </div>
            </template>
        </main>
    </StaffShell>
</template>

<style scoped>
.mobile-inbox-back {
    display: none;
}
.staff-chat-thread header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
}
.staff-chat-thread header h2 {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: clamp(1.25rem, 4vw, 1.75rem);
}
.support-inbox .chat-thread {
    padding: 0.75rem;
    gap: 0.25rem;
}
@media (max-width: 650px) {
    .staff-chat-thread,
    .support-workspace .staff-chat-thread.is-empty {
        display: none;
    }
    .mobile-thread-active .staff-chat-thread {
        display: block;
    }
    .mobile-thread-active .support-heading,
    .mobile-thread-active .chat-inbox-toolbar,
    .mobile-thread-active .support-inbox {
        display: none;
    }
    .mobile-inbox-back {
        display: inline-flex;
        min-height: 44px;
    }
    .support-inbox {
        max-height: 70dvh;
    }
}
.support-heading {
    padding-bottom: clamp(1rem, 3vw, 2rem);
}
.support-workspace {
    gap: clamp(0.75rem, 2vw, 1.5rem);
}
.support-workspace .support-inbox,
.support-workspace .staff-chat-thread {
    min-width: 0;
    border-radius: 0.75rem;
    background: var(--paper);
}
.support-inbox h2 {
    margin: 0.25rem 0.5rem 0.75rem;
    font:
        400 1.5rem/1.2 Georgia,
        serif;
}
.support-inbox .chat-thread {
    margin-bottom: 0.35rem;
    border: 1px solid var(--line);
    border-radius: 0.5rem;
}
.support-inbox .chat-thread-selected {
    border-color: var(--olive);
}
.support-state {
    padding: 0.3rem 0.65rem;
    border: 1px solid var(--line);
    border-radius: 1rem;
    background: #eef0e9;
    color: var(--ink);
    font-size: 0.85rem;
}
.support-workspace .chat-history {
    border-radius: 0.5rem;
    background: #f2f2ec;
}
.support-workspace .chat-history p {
    overflow-wrap: anywhere;
}
</style>
