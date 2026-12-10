<script setup lang="ts">
import { onMounted, onScopeDispose, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { useStaffSession } from '../../stores/staff-session';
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
const canReply = ref(false);
const draft = ref('');
const error = ref('');
const busy = ref(false);
const pending = ref<{ id: string; content: string } | null>(null);
let alive = true;
let version = 0;
let timer: ReturnType<typeof setInterval> | undefined;
function permitted() {
    return alive && session.authenticated && session.state.staff?.id === actorId;
}
function clear() {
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
    if (busy.value || pending.value || !permitted()) return;
    busy.value = true;
    error.value = '';
    const current = ++version;
    try {
        await readThread(id, true);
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
    timer = setInterval(() => {
        if (document.visibilityState === 'visible') void refresh();
    }, 8000);
});
onScopeDispose(() => {
    alive = false;
    clear();
    if (timer) clearInterval(timer);
});
</script>
<template>
    <StaffShell>
        <main id="main-content" class="staff-home page-width">
            <header class="staff-welcome">
                <p class="eyebrow">THE SEREIN CONVERSATIONS</p>
                <h1>A little help.<br /><em>A human touch.</em></h1>
                <p>
                    Guest messages for the hotel team. Refreshes every eight seconds while this page
                    is visible.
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
                    ><button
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
                <div class="staff-chat-layout">
                    <section class="chat-inbox" aria-label="Guest conversations">
                        <p v-if="!conversations.length" class="chat-disclosure">
                            No messages in this inbox yet.
                        </p>
                        <button
                            v-for="conversation in conversations"
                            :key="conversation.id"
                            class="chat-thread"
                            :class="{ 'chat-thread-selected': selected?.id === conversation.id }"
                            :disabled="busy || Boolean(pending)"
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
                    <section class="staff-chat-thread" aria-label="Selected conversation">
                        <template v-if="selected">
                            <header>
                                <h2>{{ selected.displayName }}</h2>
                                <span>{{ selected.status }}</span>
                            </header>
                            <p class="chat-disclosure">
                                Chat identity is unverified. A guest must use booking verification
                                to access a reservation.
                            </p>
                            <div
                                class="chat-history"
                                role="log"
                                aria-live="polite"
                                aria-label="Messages"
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
                                </article>
                            </div>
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
                        <p v-else class="chat-disclosure">
                            Choose a conversation to read and reply.
                        </p>
                    </section>
                </div>
            </template>
        </main>
    </StaffShell>
</template>
