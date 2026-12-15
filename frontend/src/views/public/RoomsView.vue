<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import RoomCard from '../../components/rooms/RoomCard.vue';
import { useRoomTypes } from '../../composables/useRoomTypes';
import { compareRoomIds, roomComparisonLimit } from '../../utils/room-comparison';

const { rooms, isLoading, errorMessage, loadRooms } = useRoomTypes();
const route = useRoute();
const router = useRouter();
const selected = computed(() =>
    compareRoomIds(route.query.compare).filter((id) => rooms.value.some((room) => room.id === id)),
);

function toggleRoom(id: number) {
    const ids = selected.value.includes(id)
        ? selected.value.filter((item) => item !== id)
        : [...selected.value, id];
    if (ids.length > roomComparisonLimit) return;
    void router.replace({
        query: { ...route.query, compare: ids.length ? ids.join(',') : undefined },
    });
}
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
                <RouterLink class="button button-dark" :to="{ name: 'stay-search' }">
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
            <template v-else>
                <div class="comparison-toolbar">
                    <p role="status">
                        Compare rooms · {{ selected.length }} of {{ roomComparisonLimit }} selected
                    </p>
                    <RouterLink
                        v-if="selected.length >= 2"
                        class="button button-dark"
                        :to="{
                            name: 'compare-rooms',
                            query: { ...route.query, compare: selected.join(',') },
                        }"
                        >Compare selected rooms</RouterLink
                    >
                    <p v-else>Select at least two room types.</p>
                </div>
                <div class="room-grid">
                    <RoomCard v-for="room in rooms" :key="room.id" :room="room">
                        <label class="compare-option">
                            <input
                                type="checkbox"
                                :checked="selected.includes(room.id)"
                                :disabled="
                                    selected.length >= roomComparisonLimit &&
                                    !selected.includes(room.id)
                                "
                                :aria-label="`Compare ${room.name}`"
                                @change="toggleRoom(room.id)"
                            />
                            Compare
                        </label>
                    </RoomCard>
                </div>
            </template>
        </div>
    </main>
</template>

<style scoped>
h1 {
    font-size: clamp(2.5rem, 5vw, 4.25rem);
    line-height: 1.1;
    margin-bottom: 0.65rem;
}
.comparison-toolbar {
    position: sticky;
    z-index: 2;
    top: 92px;
    display: flex;
    min-height: 4rem;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    padding-block: 0.7rem;
    border-block: 1px solid var(--line);
    margin-bottom: 1.2rem;
    background: var(--paper);
}
.compare-option {
    display: flex;
    min-height: 44px;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem clamp(12px, 1.6vw, 24px);
    border-top: 1px solid var(--line);
    cursor: pointer;
}
.compare-option input {
    width: 1rem;
    height: 1rem;
    accent-color: var(--olive);
}
.room-grid :deep(:is(input, a)) {
    scroll-margin-top: 12rem;
}
@media (max-width: 800px) {
    .comparison-toolbar {
        top: 83px;
    }
}
@media (max-width: 540px) {
    .comparison-toolbar {
        top: 79px;
    }
}
</style>
