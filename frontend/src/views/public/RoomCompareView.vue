<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { useRoomTypes } from '../../composables/useRoomTypes';
import { roomImage } from '../../content/hotel';
import { compareRoomIds, publishedRoomFacts } from '../../utils/room-comparison';
import { formatVnd, roomCountFromQuery, stayFromQuery, staySearchParams } from '../../utils/stay';

const route = useRoute();
const { rooms, isLoading, errorMessage, loadRooms } = useRoomTypes();
const ids = computed(() => compareRoomIds(route.query.compare));
const compared = computed(() =>
    ids.value.flatMap((id) => {
        const room = rooms.value.find((entry) => entry.id === id);
        return room ? [{ ...room, ...publishedRoomFacts(room.description) }] : [];
    }),
);
const missing = computed(() => ids.value.length - compared.value.length);
const stayQuery = computed(() => {
    const stay = stayFromQuery(route.query);
    return stay ? staySearchParams(stay, roomCountFromQuery(route.query.rooms, 1)) : {};
});
const catalogue = computed(() => ({ name: 'rooms', query: route.query }));
onMounted(() => {
    if (ids.value.length >= 2) void loadRooms();
});
</script>

<template>
    <main id="main-content" class="page-width compare-page">
        <header class="comparison-header">
            <div>
                <h1>Compare rooms</h1>
                <p>Review room features and starting rates before choosing your stay.</p>
            </div>
            <RouterLink class="button button-outline" :to="catalogue">Change selection</RouterLink>
        </header>
        <p v-if="isLoading" role="status">Loading selected rooms…</p>
        <div v-else-if="errorMessage" role="alert" class="empty-state">
            <p>{{ errorMessage }}</p>
            <button class="button button-outline" type="button" @click="loadRooms()">
                Try again
            </button>
        </div>
        <template v-else>
            <p v-if="missing && ids.length >= 2" role="status">
                {{ missing === 1 ? 'One selected room is' : `${missing} selected rooms are` }}
                no longer listed in the catalogue.
            </p>
            <div v-if="compared.length < 2" class="empty-state">
                <h2>Choose at least two room types</h2>
                <RouterLink class="button button-dark" :to="catalogue">Browse rooms</RouterLink>
            </div>
            <template v-else>
                <p class="table-hint">Scroll the table to see all columns.</p>
                <div
                    class="compare-table-frame"
                    role="region"
                    tabindex="0"
                    aria-label="Scrollable room comparison"
                >
                    <table class="compare-table">
                        <caption class="visually-hidden">
                            Features and starting rates for the selected room types
                        </caption>
                        <thead>
                            <tr>
                                <th scope="col">Room feature</th>
                                <th v-for="room in compared" :key="room.id" scope="col">
                                    <img
                                        :src="roomImage(room.name).src"
                                        alt=""
                                        width="320"
                                        height="200"
                                    />
                                    {{ room.name }}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <th scope="row">Guests</th>
                                <td v-for="room in compared" :key="room.id">
                                    Up to {{ room.maxGuests }}
                                </td>
                            </tr>
                            <tr>
                                <th scope="row">Room size</th>
                                <td v-for="room in compared" :key="room.id">
                                    {{ room.size ?? 'Not listed' }}
                                </td>
                            </tr>
                            <tr>
                                <th scope="row">Beds</th>
                                <td v-for="room in compared" :key="room.id">
                                    {{ room.beds ?? 'Not listed' }}
                                </td>
                            </tr>
                            <tr>
                                <th scope="row">Outlook</th>
                                <td v-for="room in compared" :key="room.id">
                                    {{ room.outlook || 'Not listed' }}
                                </td>
                            </tr>
                            <tr>
                                <th scope="row">From per night</th>
                                <td v-for="room in compared" :key="room.id">
                                    <strong>{{ formatVnd(room.pricePerNight) }} VND</strong>
                                </td>
                            </tr>
                            <tr>
                                <th scope="row">Room details</th>
                                <td v-for="room in compared" :key="room.id">
                                    <RouterLink
                                        class="button button-outline"
                                        :to="{
                                            name: 'room-detail',
                                            params: { id: room.id },
                                            query: stayQuery,
                                        }"
                                        :aria-label="`View ${room.name}`"
                                        >View room</RouterLink
                                    >
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                <div class="comparison-next">
                    <p>Rates vary by date. Check your stay for current prices and availability.</p>
                    <RouterLink
                        class="button button-dark"
                        :to="{ name: 'stay-search', query: stayQuery }"
                        >Check your dates</RouterLink
                    >
                </div>
            </template>
        </template>
    </main>
</template>

<style scoped>
.compare-page {
    padding-block: clamp(2rem, 5vw, 4rem);
}
.comparison-header,
.comparison-next {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    margin-block: 0 1.5rem;
}
.comparison-header h1 {
    font-size: clamp(2.75rem, 6vw, 4.5rem);
    line-height: 1.08;
    margin-bottom: 0.4rem;
}
.compare-table-frame {
    overflow-x: auto;
    border: 1px solid var(--line);
    border-radius: 0.75rem;
    background: var(--paper);
}
.compare-table {
    width: 100%;
    border-collapse: collapse;
    text-align: left;
}
.compare-table :is(th, td) {
    padding: clamp(0.5rem, 2vw, 1rem);
    vertical-align: top;
    border-bottom: 1px solid var(--line);
}
.compare-table :is(th, td):not(:first-child) {
    min-width: 8rem;
}
.compare-table th:first-child {
    position: sticky;
    left: 0;
    background: var(--paper);
    box-shadow: 1px 0 var(--line);
}
.compare-table thead th {
    vertical-align: bottom;
}
.compare-table thead img {
    display: block;
    width: 100%;
    max-width: 22rem;
    height: auto;
    aspect-ratio: 16 / 10;
    object-fit: cover;
    border-radius: 0.4rem;
    margin-bottom: 0.5rem;
}
.compare-table td .button {
    min-height: 44px;
    padding: 0.5rem 0.65rem;
}
.comparison-next {
    margin-top: 1rem;
}
.table-hint {
    display: none;
}
@media (max-width: 560px) {
    .table-hint {
        display: block;
        margin-bottom: 0.5rem;
        color: var(--muted);
    }
}
</style>
