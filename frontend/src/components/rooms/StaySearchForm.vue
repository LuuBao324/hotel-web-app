<script setup lang="ts">
import { reactive, ref, useId, watch } from 'vue';
import type { StayQuery } from '../../types/availability';
import { addDays, defaultStay, hotelToday } from '../../utils/stay';

const props = defineProps<{ initial?: StayQuery; loading?: boolean; compact?: boolean }>();
const emit = defineEmits<{ search: [query: StayQuery] }>();
const form = reactive<StayQuery>({ ...(props.initial ?? defaultStay()) });
const error = ref('');
const errorId = useId();
watch(
    () => props.initial,
    (value) => {
        if (value) Object.assign(form, value);
    },
);
watch(
    () => form.checkIn,
    (value) => {
        if (value && /^\d{4}-\d{2}-\d{2}$/.test(value) && form.checkOut <= value)
            form.checkOut = addDays(value, 1);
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
    emit('search', { ...form });
}
</script>

<template>
    <form
        class="stay-search"
        :class="{ 'stay-search-compact': compact }"
        aria-label="Search room availability"
        :aria-describedby="error ? errorId : undefined"
        @submit.prevent="submit"
    >
        <div class="stay-search-fields">
            <label class="stay-field"
                ><span class="field-label">CHECK-IN</span
                ><input
                    v-model="form.checkIn"
                    aria-label="Check-in date"
                    type="date"
                    :min="hotelToday()"
                    required
            /></label>
            <label class="stay-field"
                ><span class="field-label">CHECK-OUT</span
                ><input
                    v-model="form.checkOut"
                    aria-label="Check-out date"
                    type="date"
                    :min="form.checkIn ? addDays(form.checkIn, 1) : hotelToday()"
                    :max="form.checkIn ? addDays(form.checkIn, 30) : undefined"
                    required
            /></label>
            <label class="stay-field stay-guests"
                ><span class="field-label">YOUR COMPANY</span
                ><select v-model="form.guests" aria-label="Number of guests">
                    <option v-for="count in 20" :key="count" :value="count">
                        {{ count }} {{ count === 1 ? 'guest' : 'guests' }}
                    </option></select
                ><svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.2" /></svg
            ></label>
            <button class="button button-dark search-submit" type="submit" :disabled="loading">
                <span v-if="loading" class="loading-spinner" aria-hidden="true"></span
                >{{ loading ? 'Checking your dates' : 'Check availability' }}
            </button>
        </div>
        <p v-if="error" :id="errorId" class="search-validation" role="alert">{{ error }}</p>
    </form>
</template>
