<script setup lang="ts">
import type { RoomType } from '../../types/room';
import { RouterLink } from 'vue-router';

const props = defineProps<{
    room: RoomType;
}>();

const emit = defineEmits<{
    select: [room: RoomType];
}>();

function selectRoom(): void {
    emit('select', props.room);
}
</script>

<template>
    <article class="rounded-xl border border-stone-200 bg-white p-6">
        <h2 class="text-xl font-semibold">{{ props.room.name }}</h2>

        <p class="mt-2 text-stone-600">{{ props.room.description }}</p>

        <p class="mt-4">
            Price per night:
            {{
                props.room.pricePerNight.toLocaleString('vi-VN', {
                    style: 'currency',
                    currency: 'VND',
                })
            }}
        </p>

        <p>Maximum guests: {{ props.room.maxGuests }}</p>

        <button
            type="button"
            class="mt-4 rounded bg-emerald-900 px-4 py-2 text-white"
            @click="selectRoom"
        >
            Select room
        </button>
        <RouterLink
            :to="{
                name: 'room-detail',
                params: { id: props.room.id },
            }"
            class="mt-4 block text-emerald-800 underline"
        >
            View details
        </RouterLink>
    </article>
</template>
