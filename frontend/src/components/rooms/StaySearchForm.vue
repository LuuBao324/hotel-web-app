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
const emit = defineEmits<{ search: [query: StayQuery, roomCount: number] }>();
const form = reactive<StayQuery>({ ...(props.initial ?? defaultStay()) });
const roomCount = ref(props.initialRoomCount ?? 1);
const error = ref('');
const errorId = useId();
watch(
    () => props.initialRoomCount,
    (value) => {
        if (value !== undefined) roomCount.value = value;
    },
);
watch(
    () => props.initial,
    (value) => {
        if (value) Object.assign(form, value);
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
    emit('search', { ...form }, roomCount.value);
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
            <label class="stay-field stay-guests"
                ><span class="field-label">GUESTS</span
                ><select v-model="form.guests" aria-label="Number of guests">
                    <option v-for="count in 20" :key="count" :value="count">
                        {{ count }} {{ count === 1 ? 'guest' : 'guests' }}
                    </option></select
                ><svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.2" /></svg
            ></label>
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
