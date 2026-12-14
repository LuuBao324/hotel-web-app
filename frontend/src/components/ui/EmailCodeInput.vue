<script setup lang="ts">
import { nextTick, ref, useId } from 'vue';

defineProps<{ disabled?: boolean }>();
const model = defineModel<string>({ required: true });
const length = 6;
const digits = ref<string[]>(Array.from({ length }, () => ''));
const fields: HTMLInputElement[] = [];
const helpId = useId();

function setField(element: unknown, index: number) {
    if (element instanceof HTMLInputElement) fields[index] = element;
}

function selectField(event: FocusEvent) {
    if (event.currentTarget instanceof HTMLInputElement) event.currentTarget.select();
}

function focus(index = 0) {
    fields[index]?.focus();
    fields[index]?.select();
}
defineExpose({ focus });

function sync() {
    model.value = digits.value.join('');
}

async function apply(raw: string, index: number) {
    const values = raw.replace(/[^0-9]/g, '').slice(0, length);
    const start = values.length === length ? 0 : index;
    if (!values) {
        digits.value[index] = '';
        sync();
        return;
    }
    for (let offset = 0; offset < values.length && start + offset < length; offset++) {
        digits.value[start + offset] = values[offset];
    }
    sync();
    await nextTick();
    focus(Math.min(length - 1, start + values.length));
}

function input(event: Event, index: number) {
    const field = event.currentTarget;
    if (!(field instanceof HTMLInputElement)) return;
    const raw = field.value;
    if (raw && !/[0-9]/.test(raw)) {
        field.value = digits.value[index];
        return;
    }
    void apply(raw, index);
    field.value = digits.value[index];
}

function paste(event: ClipboardEvent, index: number) {
    event.preventDefault();
    const raw = event.clipboardData?.getData('text') ?? '';
    if (/[0-9]/.test(raw)) void apply(raw, index);
}

function keyboard(event: KeyboardEvent, index: number) {
    if (event.key === 'Backspace' && !digits.value[index] && index > 0) {
        event.preventDefault();
        digits.value[index - 1] = '';
        sync();
        focus(index - 1);
    } else if (event.key === 'ArrowLeft' && index > 0) {
        event.preventDefault();
        focus(index - 1);
    } else if (event.key === 'ArrowRight' && index < length - 1) {
        event.preventDefault();
        focus(index + 1);
    }
}
</script>

<template>
    <fieldset class="email-code-input" :disabled="disabled" :aria-describedby="helpId">
        <legend>Email verification code</legend>
        <p :id="helpId">Enter or paste the six-digit code. It expires after 10 minutes.</p>
        <div class="email-code-fields">
            <input
                v-for="(_, index) in digits"
                :key="index"
                :ref="(element) => setField(element, index)"
                type="text"
                inputmode="numeric"
                :autocomplete="index === 0 ? 'one-time-code' : 'off'"
                :aria-label="`Digit ${index + 1} of ${length}`"
                :value="digits[index]"
                maxlength="6"
                @focus="selectField"
                @input="input($event, index)"
                @paste="paste($event, index)"
                @keydown="keyboard($event, index)"
            />
        </div>
    </fieldset>
</template>

<style scoped>
.email-code-input {
    min-width: 0;
    padding: 0;
    border: 0;
}

.email-code-input legend {
    margin-bottom: 0.4rem;
    font-weight: 650;
}

.email-code-input p {
    margin: 0 0 1rem;
}

.email-code-fields {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: clamp(4px, 1.6vw, 12px);
    max-width: 25rem;
}

.email-code-fields input {
    box-sizing: border-box;
    width: 100%;
    min-height: 3rem;
    min-width: 0;
    padding: 0;
    border: 1px solid #a8b1a1;
    border-radius: 0.5rem;
    background: #f6f7ef;
    color: #24392e;
    text-align: center;
    font:
        600 1.5rem/1 system-ui,
        sans-serif;
    font-variant-numeric: tabular-nums;
}

.email-code-fields input:focus-visible {
    outline: 2px solid #365743;
    outline-offset: 2px;
    background: #fffdf8;
}
</style>
