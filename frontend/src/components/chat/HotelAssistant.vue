<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { askHotelAssistant, ChatError, type AssistantReply } from '../../services/conversations';

const props = defineProps<{
    staffActive: boolean;
    handoff?: (question: string) => Promise<boolean>;
}>();
const question = ref('');
const history = ref<HTMLElement | null>(null);
const input = ref<HTMLInputElement | null>(null);
const prompts = [
    { label: 'Check room availability', question: 'How do I check room availability?' },
    { label: 'Cancellation policy', question: 'What is the cancellation policy?' },
    { label: 'Pay at the hotel', question: 'Can I pay at the hotel?' },
];

function choosePrompt(text: string) {
    question.value = text;
    input.value?.focus();
}
const busy = ref(false);
const error = ref('');
const answers = ref<{ question: string; reply: AssistantReply }[]>([]);

async function forward(text: string) {
    if (!props.handoff) return false;
    const opened = await props.handoff(text);
    if (!opened)
        error.value =
            'Could not reach the hotel team. Your question is still here. Please try again.';
    else question.value = '';
    return opened;
}

async function ask() {
    const text = question.value.trim();
    if (!text || busy.value) return;
    busy.value = true;
    error.value = '';
    try {
        const reply = await askHotelAssistant(text);
        if (reply.needsStaff && props.handoff) {
            await forward(text);
            return;
        }
        answers.value = [...answers.value.slice(-9), { question: text, reply }];
        question.value = '';
        await nextTick();
        if (history.value) history.value.scrollTop = history.value.scrollHeight;
    } catch (failure) {
        if (failure instanceof ChatError && failure.code === 'VALIDATION_ERROR') {
            error.value =
                'Keep the question under 500 characters and remove contact or payment details and booking references.';
            return;
        }
        if (props.handoff) {
            await forward(text);
            return;
        }
        error.value =
            failure instanceof ChatError && failure.code === 'RATE_LIMITED'
                ? 'Too many AI requests. Try again later or contact the hotel team.'
                : 'The AI assistant is unavailable. Try again or contact the hotel team.';
    } finally {
        busy.value = false;
    }
}
</script>

<template>
    <div
        v-show="!staffActive || answers.length"
        class="hotel-assistant"
        :class="{ 'assistant-archive': staffActive }"
    >
        <component :is="staffActive ? 'details' : 'div'" class="assistant-content">
            <summary v-if="staffActive">Earlier assistant replies</summary>
            <div ref="history" class="assistant-history" tabindex="0" aria-label="AI conversation">
                <div v-if="!staffActive && !answers.length" class="assistant-welcome">
                    <img
                        src="/images/serein-courtyard-480.v1.webp"
                        alt=""
                        width="480"
                        height="180"
                    />
                    <h3>Plan your stay</h3>

                    <ul class="assistant-prompts" aria-label="Suggested questions">
                        <li v-for="prompt in prompts" :key="prompt.label">
                            <button
                                type="button"
                                :disabled="busy"
                                @click="choosePrompt(prompt.question)"
                            >
                                {{ prompt.label }} <span aria-hidden="true">↗</span>
                            </button>
                        </li>
                    </ul>
                </div>
                <div role="log" aria-label="AI assistant replies" class="assistant-turns">
                    <div v-for="(turn, index) in answers" :key="index" class="assistant-turn">
                        <article class="assistant-question">
                            <span class="visually-hidden">You</span>
                            <p>{{ turn.question }}</p>
                        </article>
                        <article class="assistant-reply">
                            <p class="assistant-author">Serein assistant</p>
                            <p>{{ turn.reply.answer }}</p>
                            <RouterLink
                                v-if="turn.reply.to"
                                class="assistant-link"
                                :to="turn.reply.to"
                            >
                                {{
                                    turn.reply.to.path === '/my-reservations'
                                        ? 'My reservations'
                                        : 'View rooms & rates'
                                }}
                                <span aria-hidden="true">→</span>
                            </RouterLink>
                        </article>
                    </div>
                </div>
            </div>
            <form v-if="!staffActive" class="assistant-composer" @submit.prevent="ask">
                <p v-if="error" class="assistant-error" role="alert">{{ error }}</p>
                <p v-if="busy" class="assistant-status" role="status">Checking your question…</p>
                <label class="visually-hidden" for="assistant-question"
                    >Question for the AI assistant</label
                >
                <div class="assistant-input-row">
                    <input
                        id="assistant-question"
                        ref="input"
                        v-model="question"
                        maxlength="500"
                        placeholder="Ask about your stay"
                        aria-describedby="assistant-privacy"
                        :readonly="busy"
                        required
                    />
                    <button class="button button-dark" :disabled="busy || !question.trim()">
                        Send
                    </button>
                </div>
                <p id="assistant-privacy" class="assistant-privacy">
                    Questions go to the AI provider first.
                    {{ handoff ? 'The hotel team can take over if needed.' : '' }}
                    Keep booking codes, contact and payment details private.
                </p>
            </form>
        </component>
    </div>
</template>

<style scoped>
.chat-panel > .hotel-assistant {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
}
.assistant-content {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
}
.chat-panel > .assistant-archive {
    flex: 0 0 auto;
    padding: 0.5rem 1rem 0;
}
.assistant-archive summary {
    padding: 0.55rem 0;
    cursor: pointer;
    font-weight: 600;
}
.assistant-archive .assistant-history {
    max-height: 10rem;
}
.assistant-history {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 1rem;
    overscroll-behavior: contain;
}
.assistant-welcome img {
    display: block;
    width: 100%;
    height: clamp(4rem, 13vh, 7rem);
    object-fit: cover;
    border-radius: 0.65rem;
}
.assistant-welcome h3 {
    margin: 0.65rem 0;
    font:
        400 1.75rem/1.15 Georgia,
        serif;
    color: var(--ink);
}
@media (max-width: 380px) {
    .assistant-history {
        max-height: 10rem;
    }
    .assistant-history {
        padding-block: 0.65rem;
    }
    .assistant-welcome img {
        height: 3.25rem;
    }
}
.assistant-prompts {
    display: grid;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
}
.assistant-prompts button {
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-height: 44px;
    width: 100%;
    padding: 0.4rem 0.75rem;
    border: 1px solid var(--line);
    border-radius: 0.5rem;
    color: var(--ink);
    background: var(--paper);
    text-align: left;
}
.assistant-prompts button:hover:not(:disabled) {
    background: #eef0e9;
}
.assistant-turn,
.assistant-turns {
    display: grid;
    gap: 0.75rem;
}
.assistant-question,
.assistant-reply {
    max-width: 100%;
    padding: 0.75rem;
    overflow-wrap: anywhere;
    border-radius: 0.65rem;
}
.assistant-question {
    justify-self: end;
    max-width: 88%;
    color: white;
    background: var(--olive);
}
.assistant-reply {
    border: 1px solid var(--line);
    background: var(--paper);
}
.assistant-question p,
.assistant-reply p {
    margin: 0;
    white-space: pre-line;
}
.assistant-reply .assistant-author {
    margin-bottom: 0.4rem;
    font-weight: 700;
    font-size: 0.82rem;
}
.assistant-link {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-height: 44px;
    margin-top: 0.3rem;
    color: var(--ink);
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 0.2em;
}
.assistant-composer {
    flex-shrink: 0;
    padding: 0.65rem 1rem 0.75rem;
    border-top: 1px solid var(--line);
    background: var(--paper);
}
.assistant-input-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.5rem;
}
.assistant-input-row input {
    min-width: 0;
    min-height: 48px;
    padding: 0.5rem 0.65rem;
    border: 1px solid #90978b;
    border-radius: 0.5rem;
    font-size: 1rem;
    color: var(--ink);
}
.assistant-input-row .button {
    min-width: 0;
    min-height: 48px;
    padding-inline: 0.85rem;
}
.assistant-privacy,
.assistant-status,
.assistant-error {
    font-size: 0.78rem;
    line-height: 1.4;
}
.assistant-privacy {
    margin: 0.4rem 0 0;
    color: #545c51;
}
.assistant-status,
.assistant-error {
    margin: 0 0 0.4rem;
}
.assistant-error {
    color: #8a3329;
}
</style>
