<script setup lang="ts">
import { onMounted } from 'vue';
import { RouterLink } from 'vue-router';
import RoomCard from '../../components/rooms/RoomCard.vue';
import { useRoomTypes } from '../../composables/useRoomTypes';

const { rooms, isLoading, errorMessage, loadRooms } = useRoomTypes();
onMounted(() => void loadRooms());
</script>

<template>
    <main id="main-content" class="rooms-section">
        <div class="page-width">
            <header class="section-heading">
                <div>
                    <h1>Rooms &amp; suites</h1>
                    <p>Compare room sizes, sleeping arrangements and rates before you choose.</p>
                </div>
                <RouterLink class="button button-dark" :to="{ name: 'home', hash: '#plan-stay' }">
                    Check your dates
                </RouterLink>
            </header>
            <p v-if="isLoading" role="status">Loading rooms…</p>
            <div v-else-if="errorMessage" class="empty-state" role="alert">
                <p>{{ errorMessage }}</p>
                <button type="button" class="button button-outline" @click="loadRooms()">
                    Try again
                </button>
            </div>
            <p v-else-if="!rooms.length">No room types are available to browse yet.</p>
            <div v-else class="room-grid">
                <RoomCard v-for="room in rooms" :key="room.id" :room="room" />
            </div>
        </div>
    </main>
</template>

<style scoped>
h1 {
    font-size: clamp(2.5rem, 5vw, 4.25rem);
    line-height: 1.1;
    margin-bottom: 0.65rem;
}
</style>
