<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue';
import { addDays, hotelToday } from '../../utils/stay';
import { calendarDateAllowed, calendarMonth, moveCalendarMonth } from '../../utils/date-picker';

const props = withDefaults(
    defineProps<{
        start: string;
        end?: string;
        label: string;
        startLabel?: string;
        endLabel?: string;
        minDate?: string;
        maxDays?: number;
        disabled?: boolean;
    }>(),
    { startLabel: 'Start date', endLabel: 'End date', minDate: '' },
);
const emit = defineEmits<{ 'update:start': [value: string]; 'update:end': [value: string] }>();
const range = computed(() => props.end !== undefined);
const today = hotelToday();
const uid = useId();
const trigger = ref<HTMLButtonElement | null>(null);
const popup = ref<HTMLDialogElement | null>(null);
const opened = ref(false);
const pendingStart = ref('');
const focusedDate = ref(today);
const visibleMonth = ref(today.slice(0, 7) + '-01');
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const normal = new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
});
const accessible = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
const heading = new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: 'long',
    timeZone: 'UTC',
});
const dateObject = (value: string) => new Date(value + 'T00:00:00Z');
const dateLabel = (value: string) => (value ? normal.format(dateObject(value)) : 'Select date');
const nextMonth = computed(() => moveCalendarMonth(visibleMonth.value, 1));
const previousMonth = computed(() => moveCalendarMonth(visibleMonth.value, -1));
const phase = computed(() =>
    !range.value
        ? 'Select a day'
        : pendingStart.value
          ? 'Select ' + props.endLabel.toLowerCase()
          : 'Select ' + props.startLabel.toLowerCase(),
);
const months = computed(() =>
    (range.value ? [visibleMonth.value, nextMonth.value] : [visibleMonth.value]).map((month) => ({
        month,
        label: heading.format(dateObject(month)),
        days: calendarMonth(month),
    })),
);
function allowed(day: string): boolean {
    return calendarDateAllowed(day, props.minDate, pendingStart.value, props.maxDays);
}
function monthAvailable(month: string): boolean {
    return (
        allowed(addDays(moveCalendarMonth(month, 1), -1)) ||
        allowed(month) ||
        (!!props.minDate &&
            props.minDate.slice(0, 7) === month.slice(0, 7) &&
            allowed(props.minDate))
    );
}
function blockedMonth(month: string): boolean {
    return !monthAvailable(month);
}
function focusDay() {
    popup.value?.querySelector<HTMLElement>('[data-day="' + focusedDate.value + '"]')?.focus();
}
function moveFocus(value: string, focus = true) {
    if (!allowed(value)) return;
    visibleMonth.value = value.slice(0, 7) + '-01';
    focusedDate.value = value;
    if (focus) void nextTick(focusDay);
}
function changeMonth(offset: number) {
    const target = moveCalendarMonth(visibleMonth.value, offset);
    if (blockedMonth(target)) return;
    const candidate = props.minDate && target < props.minDate ? props.minDate : target;
    moveFocus(candidate, false);
}
function open() {
    if (!popup.value || props.disabled || opened.value) return;
    pendingStart.value = '';
    const initial = props.start || today;
    moveFocus(initial < props.minDate ? props.minDate : initial, false);
    popup.value.showModal();
    opened.value = true;
    focusDay();
}
function close() {
    popup.value?.close();
}
function onClose() {
    opened.value = false;
    pendingStart.value = '';
    trigger.value?.focus();
}
function choose(day: string) {
    if (!allowed(day)) return;
    if (!range.value) {
        emit('update:start', day);
        close();
    } else if (!pendingStart.value || day <= pendingStart.value) {
        pendingStart.value = day;
        focusedDate.value = day;
    } else {
        emit('update:start', pendingStart.value);
        emit('update:end', day);
        close();
    }
}
function moveByKey(event: KeyboardEvent, day: string) {
    const weekday = (dateObject(day).getUTCDay() + 6) % 7;
    const daysByKey: Record<string, number> = {
        ArrowLeft: -1,
        ArrowRight: 1,
        ArrowUp: -7,
        ArrowDown: 7,
        Home: -weekday,
        End: 6 - weekday,
    };
    const delta = daysByKey[event.key];
    const target =
        delta !== undefined
            ? addDays(day, delta)
            : event.key === 'PageUp'
              ? moveCalendarMonth(day, -1)
              : event.key === 'PageDown'
                ? moveCalendarMonth(day, 1)
                : null;
    if (target) {
        event.preventDefault();
        moveFocus(target);
    }
}
function state(day: string) {
    return {
        'is-selected': pendingStart.value
            ? day === pendingStart.value
            : day === props.start || day === props.end,
        'is-between':
            !pendingStart.value &&
            range.value &&
            day > props.start &&
            !!props.end &&
            day < props.end,
        'is-today': day === today,
    };
}
</script>

<template>
    <div class="date-picker">
        <button
            ref="trigger"
            class="date-picker-trigger"
            :class="{ 'date-picker-trigger-range': range }"
            type="button"
            :disabled="disabled"
            aria-haspopup="dialog"
            :aria-expanded="opened"
            :aria-controls="uid"
            @click="open"
        >
            <svg
                class="calendar-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
            >
                <rect x="3.5" y="5" width="17" height="16" rx="3" />
                <path d="M7.5 3v4m9-4v4M4 10h16" />
            </svg>
            <span class="date-trigger-field">
                <small>{{ range ? startLabel : label }}</small>
                <strong>{{ dateLabel(start) }}</strong>
            </span>
            <span v-if="range" class="date-trigger-field">
                <small>{{ endLabel }}</small>
                <strong>{{ dateLabel(end ?? '') }}</strong>
            </span>
        </button>
        <dialog
            :id="uid"
            ref="popup"
            class="date-popup"
            :class="{ 'date-popup-range': range }"
            :aria-labelledby="uid + '-title'"
            @close="onClose"
            @click.self="close"
        >
            <div class="date-popup-panel">
                <header class="date-popup-header">
                    <div>
                        <h2 :id="uid + '-title'">{{ label }}</h2>
                        <p aria-live="polite">{{ phase }}</p>
                    </div>
                    <button
                        class="calendar-control"
                        type="button"
                        aria-label="Close calendar"
                        @click="close"
                    >
                        ×
                    </button>
                </header>
                <div class="calendar-month">
                    <button
                        class="calendar-control"
                        type="button"
                        aria-label="Previous month"
                        :disabled="blockedMonth(previousMonth)"
                        @click="changeMonth(-1)"
                    >
                        ‹
                    </button>
                    <div class="calendar-month-labels" aria-live="polite">
                        <strong v-for="month in months" :key="month.month">{{
                            month.label
                        }}</strong>
                    </div>
                    <button
                        class="calendar-control"
                        type="button"
                        aria-label="Next month"
                        :disabled="blockedMonth(nextMonth)"
                        @click="changeMonth(1)"
                    >
                        ›
                    </button>
                </div>
                <div class="calendar-grids">
                    <div class="calendar-grid" v-for="month in months" :key="month.month">
                        <span
                            v-for="weekday in weekdays"
                            :key="weekday"
                            class="calendar-weekday"
                            aria-hidden="true"
                            >{{ weekday }}</span
                        >
                        <template v-for="(day, index) in month.days" :key="day ?? 'blank-' + index">
                            <button
                                v-if="day"
                                type="button"
                                class="calendar-day"
                                :class="state(day)"
                                :aria-label="accessible.format(dateObject(day))"
                                :aria-pressed="state(day)['is-selected']"
                                :aria-current="day === today ? 'date' : undefined"
                                :data-day="day"
                                :disabled="!allowed(day)"
                                :tabindex="day === focusedDate ? 0 : -1"
                                @focus="focusedDate = day"
                                @keydown="moveByKey($event, day)"
                                @click="choose(day)"
                            >
                                {{ Number(day.slice(8)) }}
                            </button>
                            <span v-else aria-hidden="true"></span>
                        </template>
                    </div>
                </div>
                <div class="date-popup-footer">
                    <p v-if="pendingStart">{{ startLabel }} · {{ dateLabel(pendingStart) }}</p>
                    <button
                        v-if="pendingStart"
                        type="button"
                        class="text-link"
                        @click="pendingStart = ''"
                    >
                        Start over
                    </button>
                </div>
            </div>
        </dialog>
    </div>
</template>

<style scoped>
.date-picker {
    min-width: 0;
}
.date-picker-trigger {
    position: relative;
    display: grid;
    align-items: stretch;
    width: 100%;
    min-height: 68px;
    padding: 0;
    color: var(--ink);
    background: var(--paper);
    border: 1px solid var(--line);
    border-radius: 10px;
    text-align: left;
}
.date-picker-trigger-range {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
.date-picker-trigger:hover {
    border-color: var(--olive);
    background: #f4f6ef;
}
.date-trigger-field {
    display: grid;
    align-content: center;
    gap: 3px;
    min-width: 0;
    padding: 10px clamp(10px, 2vw, 22px);
}
.date-trigger-field + .date-trigger-field {
    border-left: 1px solid var(--line);
}
.date-trigger-field:last-child small {
    padding-right: 24px;
}
.date-picker-trigger small {
    font-size: 0.75rem;
    font-weight: 600;
    color: #575f53;
}
.date-picker-trigger strong {
    font-size: clamp(0.875rem, 1.4vw, 1.125rem);
    font-weight: 600;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
}
.calendar-icon {
    position: absolute;
    top: 10px;
    right: clamp(10px, 2vw, 22px);
    width: 21px;
    height: 21px;
    color: #575f53;
}
@media (max-width: 400px) {
    .calendar-icon {
        width: 16px;
        height: 16px;
    }
}
.date-popup {
    position: fixed;
    inset: 0;
    width: min(560px, calc(100vw - 32px));
    height: fit-content;
    max-height: calc(100dvh - 32px);
    margin: auto;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: 16px;
    background: var(--paper);
    color: var(--ink);
    box-shadow: 0 20px 60px #1a30252e;
    overflow: auto;
}
.date-popup-range {
    width: min(800px, calc(100vw - 32px));
}
.date-popup::backdrop {
    background: #17291d20;
}
.date-popup-panel {
    padding: clamp(14px, 3vw, 28px);
}
.date-popup-header,
.calendar-month,
.date-popup-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}
.date-popup-header h2 {
    font-size: 1.3rem;
}
.date-popup-header p,
.date-popup-footer p {
    color: #575f53;
    font-size: 0.875rem;
}
.calendar-month {
    padding: 10px 0;
}
.calendar-month-labels,
.calendar-grids {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 24px;
}
.calendar-month-labels {
    flex: 1;
    text-align: center;
}
.calendar-month-labels > :nth-child(2),
.calendar-grids > :nth-child(2) {
    display: none;
}
@media (min-width: 740px) {
    .date-popup-range .calendar-month-labels,
    .date-popup-range .calendar-grids {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .date-popup-range .calendar-month-labels > :nth-child(2) {
        display: block;
    }
    .date-popup-range .calendar-grids > :nth-child(2) {
        display: grid;
    }
}
.calendar-control {
    width: 44px;
    height: 44px;
    flex: 0 0 44px;
    border-radius: 8px;
    font-size: 1.45rem;
}
.calendar-control:hover:not(:disabled) {
    background: #e5ebe1;
}
.calendar-grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    row-gap: 2px;
    text-align: center;
}
.calendar-weekday {
    font-size: 0.75rem;
    color: #575f53;
    padding-bottom: 6px;
}
.calendar-day {
    width: 100%;
    min-height: 46px;
    border: 1px solid transparent;
    border-radius: 8px;
    font-size: 0.875rem;
}
.calendar-day:hover:not(:disabled) {
    background: #e5ebe1;
}
.calendar-day.is-today {
    border-color: #83967c;
}
.calendar-day.is-between {
    background: #e5ebe1;
    border-radius: 2px;
}
.calendar-day.is-selected,
.calendar-day.is-selected:hover:not(:disabled) {
    background: var(--olive);
    color: white;
}
.calendar-day:focus-visible {
    position: relative;
    z-index: 1;
    outline-offset: -2px;
}
.calendar-day:disabled {
    opacity: 0.38;
}
.date-popup-footer {
    margin-top: 8px;
}
.date-popup-footer:empty {
    display: none;
}
@media (max-width: 600px) {
    .date-popup {
        inset: auto 0 0;
        width: 100%;
        max-width: none;
        border-radius: 18px 18px 0 0;
        max-height: calc(100dvh - 16px);
    }
    .date-popup-panel {
        padding-bottom: max(16px, env(safe-area-inset-bottom));
    }
}
</style>
