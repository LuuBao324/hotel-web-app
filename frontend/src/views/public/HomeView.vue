<script setup lang="ts">
import { computed, onMounted, watch, ref } from 'vue';
import RoomCard from '../../components/rooms/RoomCard.vue';
import type { RoomType } from '../../types/room.js';
import { useRoomTypes } from '../../composables/useRoomTypes.js';

const { rooms, isLoading, errorMessage, loadRooms: loadRoomTypes } = useRoomTypes();
const selectedRoom = ref<RoomType | null>(null);
const nights = ref(1);
const guests = ref<number>(1);

const totalPrice = computed(() => {
    if (!selectedRoom.value) {
        return 0;
    }

    return selectedRoom.value.pricePerNight * nights.value;
});

watch(guests, () => {
    void loadRooms();
});

function handleSelectRoom(room: RoomType): void {
    selectedRoom.value = room;
}

function decreaseNights(): void {
    if (nights.value > 1) {
        nights.value -= 1;
    }
}

async function loadRooms(): Promise<void> {
    selectedRoom.value = null;

    await loadRoomTypes(guests.value);
}

onMounted(loadRooms);
</script>

<template>
    <main class="mx-auto max-w-5xl p-6">
        <h1 class="text-3xl font-semibold">Rooms and suites</h1>

        <div class="mt-6">
            <label for="guests" class="block font-medium">Number of Guests</label>

            <select id="guests" v-model="guests" class="mt-2 rounded border bg-white px-4 py-2">
                <option v-for="count in 5" :key="count" :value="count">{{ count }} guest(s)</option>
            </select>
        </div>

        <p v-if="isLoading" class="mt-6 text-stone-600">Loading rooms...</p>

        <div v-else-if="errorMessage" class="mt-6">
            <p role="alert" class="text-red-700">Error: {{ errorMessage }}</p>

            <button type="button" class="mt-3 rounded border px-4 py-2" @click="loadRooms">
                Try Again
            </button>
        </div>

        <div v-if="!isLoading && !errorMessage" class="mt-6 grid gap-4 md:grid-cols-3">
            <RoomCard
                v-for="room in rooms"
                :key="room.id"
                :room="room"
                @select="handleSelectRoom"
            />
        </div>

        <p v-if="!isLoading && !errorMessage && rooms.length === 0" class="mt-6 text-stone-600">
            No rooms match {{ guests }} guest(s).
        </p>

        <section v-if="selectedRoom" class="mt-8 rounded-xl bg-white p-6">
            <h2 class="text-xl font-semibold">Selected: {{ selectedRoom.name }}</h2>

            <div class="mt-4 flex items-center gap-4">
                <button
                    type="button"
                    class="rounded border px-4 py-2 disabled:opacity-40"
                    :disabled="nights <= 1"
                    @click="decreaseNights"
                >
                    −
                </button>

                <span>{{ nights }} night(s)</span>

                <button type="button" class="rounded border px-4 py-2" @click="nights += 1">
                    +
                </button>
            </div>

            <p class="mt-4 font-semibold">
                Total:
                {{
                    totalPrice.toLocaleString('vi-VN', {
                        style: 'currency',
                        currency: 'VND',
                    })
                }}
            </p>
        </section>
    </main>
</template>
