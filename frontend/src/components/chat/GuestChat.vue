<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from 'vue';
import { chatCapabilities, createGuestChatClient } from '../../services/conversations';
import HotelAssistant from './HotelAssistant.vue';
import {
    createChatUpdateQueue,
    createTypingPulse,
    chatConnectionLabel,
    type ChatConnection,
} from '../../services/chat-realtime';
import { useGuestChatSession } from '../../composables/useGuestChatSession';

const enabled = ref(false);
const assistantEnabled = ref(false);
const assistantMode = computed(() => assistantEnabled.value && !state.conversation);
const client = createGuestChatClient();
const chat = useGuestChatSession(client);
const state = chat.state;
const connection = ref<ChatConnection>('connecting');
const staffTyping = ref(false);
const typingPulse = createTypingPulse((typing) => client.typing(typing));
let stopUpdates: (() => void) | undefined;
const updates = createChatUpdateQueue(
    () => chat.sync(),
    () => state.starting || state.sending || state.closing || state.reading,
);
watch(
    () => [state.starting, state.sending, state.closing, state.reading],
    () => updates.resume(),
);
watch(
    () => state.conversation?.id,
    (id) => {
        typingPulse.stop();
        staffTyping.value = false;
        stopUpdates?.();
        if (id)
            stopUpdates = client.subscribeUpdates(
                () => updates.request(),
                (value) => {
                    connection.value = value;
                },
                (notice) => {
                    staffTyping.value = notice.typing;
                },
            );
    },
);
watch(
    () => [state.accessExpired, state.conversation?.status],
    () => {
        if (state.accessExpired || state.conversation?.status === 'CLOSED') stopUpdates?.();
    },
);
const launcher = ref<HTMLButtonElement | null>(null);
const chatHeading = ref<HTMLHeadingElement | null>(null);
const composer = ref<HTMLTextAreaElement | null>(null);
const history = ref<HTMLElement | null>(null);
const nearBottom = ref(true);
const newMessages = ref(false);
const ending = ref(false);
const writing = computed(() => state.starting || state.sending || state.closing);
const readOnly = computed(
    () => state.accessExpired || !state.canReply || state.conversation?.status === 'CLOSED',
);
watch(readOnly, (value) => {
    if (value) {
        typingPulse.stop();
        staffTyping.value = false;
    }
});
let alive = true;
let timer: ReturnType<typeof setInterval> | undefined;
let lastReconciliation = 0;
function reconcileVisible() {
    if (document.visibilityState !== 'visible' || !state.conversation || state.accessExpired)
        return;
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

async function scrollToLatest() {
    await nextTick();
    if (history.value) history.value.scrollTop = history.value.scrollHeight;
    newMessages.value = false;
    nearBottom.value = true;
}
function trackScroll() {
    const element = history.value;
    if (!element) return;
    nearBottom.value = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    if (nearBottom.value) newMessages.value = false;
}
async function showChat() {
    chat.show();
    await nextTick();
    if (!readOnly.value) typingPulse.input(Boolean(state.draft.trim()));
    chatHeading.value?.focus();
    await scrollToLatest();
    void chat.sync();
}
async function hideChat() {
    typingPulse.stop();
    chat.minimize();
    ending.value = false;
    await nextTick();
    launcher.value?.focus();
}
async function handoff(question: string): Promise<boolean> {
    if (!enabled.value) return false;
    const opened = await chat.startWithMessage(question);
    if (opened && state.open) {
        await nextTick();
        composer.value?.focus();
    }
    return opened;
}
async function sendFirst() {
    await handoff(state.draft);
}
async function send() {
    typingPulse.stop();
    nearBottom.value = true;
    await chat.send();
    await nextTick();
    composer.value?.focus();
}
function onDraftInput(event: Event) {
    if (event.target instanceof HTMLTextAreaElement)
        typingPulse.input(Boolean(event.target.value.trim()));
}
function sendOnEnter(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void send();
    }
}
async function endConversation() {
    await chat.end();
    ending.value = false;
}
function messageTime(timestamp: string) {
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
    }).format(new Date(timestamp));
}
watch(
    () => [state.messages.length, state.pending?.id],
    () => {
        if (!state.open) return;
        if (nearBottom.value) void scrollToLatest();
        else newMessages.value = true;
    },
);
onMounted(async () => {
    const capabilities = await chatCapabilities();
    if (!alive) return;
    enabled.value = capabilities.staff;
    assistantEnabled.value = capabilities.assistant;
    if (!alive || !enabled.value) return;
    timer = setInterval(reconcileVisible, 8000);
    document.addEventListener('visibilitychange', onVisibility);
});
onScopeDispose(() => {
    typingPulse.stop();
    alive = false;
    if (timer) clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    stopUpdates?.();
    updates.stop();
    chat.dispose();
});
</script>

<template>
    <div v-if="enabled || assistantEnabled" class="guest-chat">
        <button
            ref="launcher"
            class="chat-launcher"
            type="button"
            :aria-expanded="state.open"
            aria-controls="hotel-chat-panel"
            :aria-label="
                state.open
                    ? 'Minimize hotel chat'
                    : `Chat with Serein${state.unread ? `, ${state.unread} unread messages` : ''}`
            "
            @click="state.open ? hideChat() : showChat()"
        >
            <svg v-if="!state.open" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                    d="M20 11.5a8 8 0 0 1-8 8H7l-4 2v-6a8 8 0 1 1 17-4Z"
                    stroke="currentColor"
                    stroke-width="1.7"
                    stroke-linejoin="round"
                />
                <path
                    d="M8 10h8M8 14h5"
                    stroke="currentColor"
                    stroke-width="1.7"
                    stroke-linecap="round"
                />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                    d="m6 9 6 6 6-6"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                />
            </svg>
            <span v-if="state.unread" class="chat-unread-badge" aria-hidden="true">{{
                state.unread > 99 ? '99+' : state.unread
            }}</span>
        </button>
        <section
            v-show="state.open"
            id="hotel-chat-panel"
            class="chat-panel"
            aria-labelledby="hotel-chat-title"
            @keydown.esc="hideChat"
        >
            <header class="guest-chat-header">
                <span class="chat-team-avatar" aria-hidden="true">s.</span>
                <div class="chat-team-heading">
                    <h2 id="hotel-chat-title" ref="chatHeading" tabindex="-1">Serein guest care</h2>
                    <p>
                        {{
                            assistantMode
                                ? 'AI assistant'
                                : state.conversation
                                  ? chatConnectionLabel(connection)
                                  : 'Hotel team · replies appear here'
                        }}
                    </p>
                </div>
                <button
                    class="chat-icon-button"
                    type="button"
                    aria-label="Minimize chat and keep conversation"
                    @click="hideChat"
                >
                    −
                </button>
            </header>
            <HotelAssistant
                v-if="assistantEnabled"
                :staff-active="!assistantMode"
                :handoff="enabled ? handoff : undefined"
            />
            <p v-if="!assistantMode" class="guest-chat-notice">
                {{
                    assistantEnabled
                        ? state.messages.some((message) => message.sender === 'GUEST')
                            ? 'Sent to the hotel team. Replies will appear here.'
                            : 'Your conversation with the hotel team.'
                        : 'A conversation with our hotel team. Keep passwords and payment details private.'
                }}
            </p>
            <p v-if="!assistantMode && state.syncError" class="guest-chat-connection" role="status">
                {{ state.syncError }}
                <button
                    type="button"
                    class="text-link"
                    :disabled="state.reading || writing"
                    @click="chat.sync()"
                >
                    Refresh messages
                </button>
            </p>
            <p v-if="!assistantMode && state.error" class="chat-error" role="alert">
                {{ state.error }}
            </p>
            <form
                v-if="!assistantMode && !state.conversation"
                class="chat-start"
                @submit.prevent="sendFirst"
            >
                <h3>How can we help?</h3>
                <label for="chat-name"
                    >Your name <span class="field-optional">Optional</span
                    ><input
                        id="chat-name"
                        v-model="state.name"
                        maxlength="80"
                        placeholder="What should we call you?"
                        autocomplete="nickname"
                        :disabled="state.starting"
                /></label>
                <label for="chat-first-message">
                    Message
                    <textarea
                        id="chat-first-message"
                        v-model="state.draft"
                        rows="3"
                        maxlength="2000"
                        required
                        :disabled="writing"
                        placeholder="Ask about a stay or service"
                    ></textarea>
                </label>
                <button class="button button-dark" :disabled="writing || !state.draft.trim()">
                    {{ state.starting ? 'Opening chat…' : 'Send message' }}
                </button>
                <p class="guest-chat-access-note">
                    Your chat stays available while you browse this site in this tab. Refreshing the
                    page loses private access.
                </p>
            </form>
            <template v-else-if="!assistantMode && state.conversation">
                <div
                    ref="history"
                    class="chat-history guest-chat-history"
                    role="log"
                    aria-live="polite"
                    aria-relevant="additions"
                    aria-label="Conversation messages"
                    tabindex="0"
                    @scroll="trackScroll"
                >
                    <p v-if="!state.messages.length && !state.pending" class="chat-empty-message">
                        Hello {{ state.conversation.displayName }}. What can we help you with today?
                    </p>
                    <article
                        v-for="message in state.messages"
                        :key="message.id"
                        class="chat-bubble"
                        :class="{ 'chat-bubble-own': message.sender === 'GUEST' }"
                    >
                        <span class="visually-hidden">{{
                            message.sender === 'GUEST' ? 'You' : 'Hotel team'
                        }}</span>
                        <p>{{ message.content }}</p>
                        <time :datetime="message.createdAt"
                            >{{ messageTime(message.createdAt)
                            }}<span v-if="message.sender === 'GUEST'" aria-label="Sent">
                                · Sent</span
                            ></time
                        >
                    </article>
                    <article
                        v-if="state.pending"
                        class="chat-bubble chat-bubble-own chat-bubble-pending"
                        :aria-label="
                            state.sending ? 'Sending your message' : 'Message not yet confirmed'
                        "
                    >
                        <p>{{ state.pending.content }}</p>
                        <span class="chat-message-state">{{
                            state.sending ? 'Sending…' : 'Not confirmed · retry below'
                        }}</span>
                    </article>
                </div>
                <p v-if="staffTyping && !readOnly" class="chat-typing" role="status">
                    <span class="chat-typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                    <span class="sr-only">Composing a message…</span>
                </p>
                <button
                    v-if="newMessages"
                    type="button"
                    class="chat-new-messages"
                    @click="scrollToLatest"
                >
                    New messages ↓
                </button>
                <div v-if="readOnly" class="chat-read-only" role="status">
                    <strong>{{
                        state.accessExpired
                            ? 'Your private chat access has expired.'
                            : 'This conversation is read-only.'
                    }}</strong>
                    <p>
                        Your messages stay here. You can start a new conversation when you need us.
                    </p>
                    <button
                        type="button"
                        class="button button-outline"
                        :disabled="writing"
                        @click="chat.start(true)"
                    >
                        {{ state.starting ? 'Opening…' : 'Start a new conversation' }}
                    </button>
                </div>
                <form v-else class="chat-composer guest-chat-composer" @submit.prevent="send">
                    <label class="visually-hidden" for="guest-chat-message"
                        >Message to the hotel team</label
                    >
                    <textarea
                        id="guest-chat-message"
                        ref="composer"
                        v-model="state.draft"
                        maxlength="2000"
                        rows="2"
                        :disabled="writing || Boolean(state.pending)"
                        placeholder="Write a message…"
                        required
                        @input="onDraftInput"
                        @keydown="sendOnEnter"
                    ></textarea>
                    <button
                        class="chat-send-button"
                        type="submit"
                        :disabled="writing || (!state.pending && !state.draft.trim())"
                        :aria-label="state.pending ? 'Retry the same message' : 'Send message'"
                    >
                        <span
                            v-if="state.sending"
                            class="loading-spinner"
                            aria-hidden="true"
                        ></span>
                        <span v-else-if="state.pending" class="chat-retry-label">Retry</span>
                        <svg v-else viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path
                                d="m4 4 17 8-17 8 3-8-3-8Zm3 8h14"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linejoin="round"
                            />
                        </svg>
                    </button>
                    <p class="chat-composer-help">
                        {{
                            state.pending
                                ? 'Retry keeps the same message. Your conversation stays here.'
                                : 'Enter to send · Shift + Enter for a new line'
                        }}
                    </p>
                </form>
                <footer class="guest-chat-footer">
                    <span>{{
                        state.conversation.status === 'CLOSED'
                            ? 'Conversation ended'
                            : 'Private conversation'
                    }}</span>
                    <button
                        v-if="!readOnly && !ending"
                        type="button"
                        class="text-link"
                        :disabled="writing || Boolean(state.pending)"
                        @click="ending = true"
                    >
                        End chat
                    </button>
                </footer>
                <div
                    v-if="ending && !readOnly"
                    class="chat-end-confirmation"
                    role="group"
                    aria-label="End conversation confirmation"
                >
                    <p>End this conversation? The messages will stay visible here.</p>
                    <button
                        type="button"
                        class="text-link"
                        :disabled="writing"
                        @click="endConversation"
                    >
                        {{ state.closing ? 'Ending…' : 'End conversation' }}
                    </button>
                    <button
                        type="button"
                        class="text-link"
                        :disabled="writing"
                        @click="ending = false"
                    >
                        Keep chatting
                    </button>
                </div>
            </template>
        </section>
    </div>
</template>
