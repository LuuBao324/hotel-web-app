<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import StaySearchForm from '../../components/rooms/StaySearchForm.vue';
import { courtyardImage } from '../../content/hotel';
import type { StayQuery } from '../../types/availability';
import {
    defaultStay,
    roomCountFromQuery,
    roomSelectionLocation,
    stayFromQuery,
    staySearchParams,
} from '../../utils/stay';

const route = useRoute();
const router = useRouter();
const initialStay = computed(() => stayFromQuery(route.query) ?? defaultStay());
const roomCount = computed(() => roomCountFromQuery(route.query.rooms, 1));

async function search(stay: StayQuery, rooms: number) {
    await router.replace({ name: 'stay-search', query: staySearchParams(stay, rooms) });
    await router.push(roomSelectionLocation(stay, rooms));
}
</script>

<template>
    <main id="main-content" class="page-width stay-page">
        <header>
            <h1>Find your stay</h1>
            <p>Choose your dates and guests to see rooms and prices for the whole stay.</p>
        </header>
        <StaySearchForm :initial="initialStay" :initial-room-count="roomCount" @search="search" />
        <img
            :src="courtyardImage.src"
            :srcset="courtyardImage.srcset"
            sizes="(max-width: 700px) 100vw, 85vw"
            width="1536"
            :height="courtyardImage.height"
            alt="The palm-lined pool courtyard at Serein"
        />
    </main>
</template>

<style scoped>
.stay-page {
    display: grid;
    gap: 1.5rem;
    padding-block: clamp(2rem, 6vw, 5rem);
}
.stay-page h1 {
    font-size: clamp(2.8rem, 6vw, 5rem);
    line-height: 1.05;
    margin-bottom: 0.6rem;
}
.stay-page img {
    width: 100%;
    height: clamp(12rem, 36vw, 27rem);
    border-radius: 0.75rem;
    object-fit: cover;
}
</style>
