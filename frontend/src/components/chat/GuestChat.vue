<script setup lang="ts">
import { nextTick, onMounted, onScopeDispose, ref } from 'vue';
import {
    chatCapability,
    createGuestChatClient,
    ChatError,
    chatMessageWasRejected,
    pendingMessageDelivered,
    type Conversation,
    type ChatMessage,
} from '../../services/conversations';
const enabled = ref(false);
const open = ref(false);
const name = ref('');
const draft = ref('');
const conversation = ref<Conversation | null>(null);
const messages = ref<ChatMessage[]>([]);
const busy = ref(false);
const error = ref('');
const canReply = ref(true);
const pending = ref<{ id: string; content: string } | null>(null);
const history = ref<HTMLElement | null>(null);
const client = createGuestChatClient();
let alive = true;
let revision = 0;
let timer: ReturnType<typeof setInterval> | undefined;
function forget() {
    revision++;
    client.reset();
    conversation.value = null;
    messages.value = [];
    pending.value = null;
    draft.value = '';
    canReply.value = true;
}
function fail(value: unknown) {
    error.value = value instanceof Error ? value.message : 'Chat is unavailable.';
    if (value instanceof ChatError && value.status === 401) forget();
}
async function scroll() {
    await nextTick();
    history.value?.scrollTo({ top: history.value.scrollHeight, behavior: 'smooth' });
}
async function read() {
    if (!conversation.value || busy.value || !open.value) return;
    const version = revision;
    busy.value = true;
    try {
        for (let page = 0; page < 4; page++) {
            const result = await client.read(messages.value.at(-1)?.sequence ?? 0);
            if (!alive || version !== revision) return;
            conversation.value = result.conversation;
            canReply.value = result.canReply;
            messages.value.push(...result.messages);
            if (pendingMessageDelivered(result.messages, pending.value, 'GUEST')) {
                pending.value = null;
                draft.value = '';
                error.value = '';
            }
            if (!result.hasMore) break;
        }
        await scroll();
    } catch (value) {
        if (alive && version === revision) fail(value);
    } finally {
        if (alive) busy.value = false;
    }
}
async function start() {
    if (busy.value) return;
    const version = revision;
    busy.value = true;
    error.value = '';
    try {
        const result = await client.start(name.value.trim() || 'Guest');
        if (!alive || version !== revision) return;
        conversation.value = result;
    } catch (value) {
        if (alive && version === revision) fail(value);
    } finally {
        if (alive) busy.value = false;
    }
}
async function send() {
    if (busy.value || !canReply.value || !conversation.value) return;
    if (!pending.value) {
        const content = draft.value.trim();
        if (!content) return;
        pending.value = { id: crypto.randomUUID(), content };
    }
    const message = pending.value;
    const version = revision;
    busy.value = true;
    error.value = '';
    try {
        await client.send(message.id, message.content);
        if (!alive || version !== revision) return;
        pending.value = null;
        draft.value = '';
    } catch (value) {
        if (alive && version === revision) {
            if (chatMessageWasRejected(value)) pending.value = null;
            fail(value);
        }
    } finally {
        if (alive) busy.value = false;
    }
    if (alive && version === revision) await read();
}
async function end() {
    if (busy.value) return;
    const version = revision;
    busy.value = true;
    error.value = '';
    try {
        await client.close();
        if (alive && version === revision) forget();
    } catch (value) {
        if (alive && version === revision) fail(value);
    } finally {
        if (alive) busy.value = false;
    }
}
onMounted(async () => {
    enabled.value = await chatCapability();
    if (!alive) return;
    timer = setInterval(() => {
        if (document.visibilityState === 'visible') void read();
    }, 8000);
});
onScopeDispose(() => {
    alive = false;
    forget();
    if (timer) clearInterval(timer);
});
</script>
<template>
    <div v-if="enabled" class="guest-chat">
        <button
            class="chat-launcher"
            :aria-expanded="open"
            aria-controls="hotel-chat-panel"
            @click="
                open = !open;
                if (open) read();
            "
        >
            {{ open ? 'Close chat' : 'Talk to Serein' }}
            <span aria-hidden="true">{{ open ? '×' : '↗' }}</span>
        </button>
        <section
            v-if="open"
            id="hotel-chat-panel"
            class="chat-panel"
            aria-label="Hotel staff chat"
            @keydown.esc="open = false"
        >
            <header>
                <div>
                    <p class="eyebrow">A LITTLE HELP, FROM US</p>
                    <h2>Talk to the hotel.</h2>
                </div>
                <button class="text-link" aria-label="Hide chat" @click="open = false">×</button>
            </header>
            <p class="chat-disclosure">
                Messages go to our hotel team. Replies may take a little time. This is not an AI
                assistant.
            </p>
            <p v-if="error" class="chat-error" role="alert">{{ error }}</p>
            <form v-if="!conversation" class="chat-start" @submit.prevent="start">
                <label for="chat-name"
                    >What should we call you?<input
                        id="chat-name"
                        v-model="name"
                        maxlength="80"
                        placeholder="Your name (optional)"
                        autocomplete="off"
                /></label>
                <p>
                    Your chat access stays in this page's memory. Refreshing loses access; the
                    session expires after 24 hours. Do not send passwords or payment details.
                </p>
                <button class="button button-dark" :disabled="busy">Start conversation</button>
            </form>
            <template v-else>
                <div
                    ref="history"
                    class="chat-history"
                    role="log"
                    aria-live="polite"
                    aria-label="Conversation messages"
                >
                    <p v-if="!messages.length" class="chat-disclosure">
                        Hello {{ conversation.displayName }}. Leave your question below.
                    </p>
                    <article
                        v-for="message in messages"
                        :key="message.id"
                        class="chat-bubble"
                        :class="{ 'chat-bubble-own': message.sender === 'GUEST' }"
                    >
                        <strong>{{
                            message.sender === 'GUEST'
                                ? 'You'
                                : message.sender === 'STAFF'
                                  ? 'Hotel team'
                                  : 'Assistant'
                        }}</strong>
                        <p>{{ message.content }}</p>
                    </article>
                </div>
                <form
                    v-if="canReply && conversation.status === 'OPEN'"
                    class="chat-composer"
                    @submit.prevent="send"
                >
                    <label class="sr-only" for="guest-chat-message">Message</label
                    ><textarea
                        id="guest-chat-message"
                        v-model="draft"
                        maxlength="2000"
                        rows="3"
                        :disabled="busy || Boolean(pending)"
                        placeholder="How can we help?"
                        required
                    ></textarea>
                    <button
                        class="button button-dark"
                        :disabled="busy || (!pending && !draft.trim())"
                    >
                        {{ pending ? 'Retry message' : 'Send message' }}
                    </button>
                </form>
                <p v-else class="chat-disclosure">
                    This conversation is read-only. End it below to start a new one.
                </p>
                <button class="text-link chat-end" :disabled="busy" @click="end">
                    End conversation and clear this page
                </button>
            </template>
        </section>
    </div>
</template>
