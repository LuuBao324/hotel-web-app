<script setup lang="ts">
import { reactive, ref, useId, watch } from 'vue';
import type { StayQuery } from '../../types/availability';
import DatePicker from '../ui/DatePicker.vue';
import { defaultStay, hotelToday } from '../../utils/stay';

const props = defineProps<{
    initial?: StayQuery;
    initialRoomCount?: number;
    loading?: boolean;
    compact?: boolean;
}>();
const emit = defineEmits<{
    search: [query: StayQuery, roomCount: number];
    criteriaChange: [];
}>();
const form = reactive<StayQuery>({ ...(props.initial ?? defaultStay()) });
const children = ref(form.children ?? 0);
const adults = ref(form.guests - children.value);
const roomCount = ref(props.initialRoomCount ?? 1);
const error = ref('');
const errorId = useId();
watch([() => form.checkIn, () => form.checkOut, adults, children, roomCount], () => {
    emit('criteriaChange');
});
watch(
    () => props.initialRoomCount,
    (value) => {
        if (value !== undefined) roomCount.value = value;
    },
);
watch(
    () => props.initial,
    (value) => {
        if (value) {
            Object.assign(form, value);
            children.value = value.children ?? 0;
            adults.value = value.guests - children.value;
        }
    },
);

function submit(): void {
    error.value = '';
    const nights =
        (new Date(`${form.checkOut}T00:00:00Z`).getTime() -
            new Date(`${form.checkIn}T00:00:00Z`).getTime()) /
        86400000;
    if (
        !form.checkIn ||
        !form.checkOut ||
        form.checkIn < hotelToday() ||
        !Number.isInteger(nights) ||
        nights < 1 ||
        nights > 30
    ) {
        error.value = 'Choose an arrival from today and a stay of 1–30 nights.';
        return;
    }
    if (adults.value < roomCount.value || adults.value + children.value > 20) {
        error.value = 'Choose at least one adult per room and up to 20 guests in total.';
        return;
    }
    emit(
        'search',
        {
            checkIn: form.checkIn,
            checkOut: form.checkOut,
            guests: adults.value + children.value,
            children: children.value,
        },
        roomCount.value,
    );
}
</script>

<template>
    <form
        class="stay-search"
        :class="{
            'stay-search-compact': compact,
            'stay-search-with-rooms': initialRoomCount !== undefined,
        }"
        aria-label="Search room availability"
        :aria-describedby="error ? errorId : undefined"
        @submit.prevent="submit"
    >
        <div class="stay-search-fields">
            <DatePicker
                class="stay-dates"
                v-model:start="form.checkIn"
                v-model:end="form.checkOut"
                label="Stay dates"
                start-label="Check-in"
                end-label="Check-out"
                :min-date="hotelToday()"
                :max-days="30"
            />
            <div class="stay-field stay-party">
                <label
                    ><span class="field-label">Adults</span
                    ><select v-model.number="adults">
                        <option v-for="count in 20" :key="count" :value="count">
                            {{ count }}
                        </option>
                    </select></label
                >
                <label
                    ><span class="field-label">Children <small>0–11</small></span>
                    <select v-model.number="children">
                        <option v-for="count in 20" :key="count - 1" :value="count - 1">
                            {{ count - 1 }}
                        </option>
                    </select>
                </label>
            </div>
            <label v-if="initialRoomCount !== undefined" class="stay-field stay-guests">
                <span class="field-label">ROOMS</span>
                <select v-model.number="roomCount" aria-label="Number of rooms">
                    <option v-for="count in 4" :key="count" :value="count">
                        {{ count }} {{ count === 1 ? 'room' : 'rooms' }}
                    </option>
                </select>
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.2" />
                </svg>
            </label>
            <button class="button button-dark search-submit" type="submit" :disabled="loading">
                <span v-if="loading" class="loading-spinner" aria-hidden="true"></span
                >{{ loading ? 'Checking your dates' : 'Check availability' }}
            </button>
        </div>
        <p v-if="error" :id="errorId" class="search-validation" role="alert">{{ error }}</p>
    </form>
</template>

<style scoped>
.stay-party {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-content: center;
    gap: 0.6rem;
    padding-inline: 0.6rem;
    border: 0;
}
.stay-party .field-label {
    font-size: 0.76rem;
    letter-spacing: 0;
    margin-bottom: 0.2rem;
}
.stay-party small {
    white-space: nowrap;
}
.stay-party select {
    appearance: auto;
    padding: 0.15rem;
    min-height: 2rem;
    border: 1px solid var(--line);
    border-radius: 0.3rem;
}
</style>
