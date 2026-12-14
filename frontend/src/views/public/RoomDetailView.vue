<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useRoomType } from '../../composables/useRoomType';
import { useAvailability } from '../../composables/useAvailability';
import StaySearchForm from '../../components/rooms/StaySearchForm.vue';
import { roomImage, roomMood } from '../../content/hotel';
import {
    defaultStay,
    formatDate,
    formatVnd,
    roomCountFromQuery,
    roomTypeIdFromQuery,
    stayFromQuery,
} from '../../utils/stay';
import type { StayQuery } from '../../types/availability';

const route = useRoute();
const router = useRouter();
const roomId = computed(() => roomTypeIdFromQuery(route.params.id));
const roomCount = ref(roomCountFromQuery(route.query.rooms, 1));
const { room, isLoading, isNotFound, errorMessage, loadRoom } = useRoomType();
const { result, isSearching, searchError, hasSearched, search, clear } = useAvailability();
const initialStay = computed(() => stayFromQuery(route.query) ?? defaultStay());
const selectedAvailability = computed(() =>
    result.value?.data.find((entry) => entry.roomType.id === roomId.value),
);
const canReserve = computed(() => {
    const option = selectedAvailability.value;
    return (
        !!option &&
        !!result.value &&
        option.availableRooms >= roomCount.value &&
        option.roomType.maxGuests * roomCount.value >= result.value.stay.guests
    );
});
const groupLink = computed(() => ({
    name: 'booking',
    params: { id: 'group' },
    query: {
        checkIn: initialStay.value.checkIn,
        checkOut: initialStay.value.checkOut,
        guests: String(initialStay.value.guests),
        rooms: String(roomCount.value),
    },
}));
const reserveLink = computed(() =>
    roomCount.value > 1
        ? {
              ...groupLink.value,
              query: { ...groupLink.value.query, preferredRoom: String(roomId.value) },
          }
        : { name: 'booking', params: { id: String(roomId.value) }, query: groupLink.value.query },
);
const compareLink = computed(() => ({
    name: 'home',
    hash: '#rooms',
    query: result.value
        ? {
              checkIn: result.value.stay.checkIn,
              checkOut: result.value.stay.checkOut,
              guests: String(result.value.stay.guests),
          }
        : {},
}));

watch(
    roomId,
    (id) => {
        clear();
        void loadRoom(id);
    },
    { immediate: true },
);

watch(
    () => [
        roomId.value,
        route.query.checkIn,
        route.query.checkOut,
        route.query.guests,
        roomCount.value,
    ],
    () => {
        const stay = stayFromQuery(route.query);
        if (roomId.value !== null && stay)
            void search(stay, roomCount.value > 1 ? roomCount.value : undefined);
        else clear();
    },
    { immediate: true },
);

async function checkStay(query: StayQuery): Promise<void> {
    const current = stayFromQuery(route.query);
    if (current && JSON.stringify(current) === JSON.stringify(query)) {
        await search(query, roomCount.value > 1 ? roomCount.value : undefined);
        return;
    }
    await router.replace({
        name: 'room-detail',
        params: { id: route.params.id },
        query: { checkIn: query.checkIn, checkOut: query.checkOut, guests: String(query.guests) },
    });
}
</script>

<template>
    <main id="main-content" class="detail-page page-width">
        <nav class="breadcrumbs" aria-label="Breadcrumb">
            <RouterLink :to="{ name: 'home' }">Home</RouterLink><span aria-hidden="true">/</span
            ><RouterLink :to="{ name: 'home', hash: '#rooms' }">Our rooms</RouterLink
            ><span v-if="room" aria-hidden="true">/</span
            ><span v-if="room" aria-current="page">{{ room.name }}</span>
        </nav>
        <div v-if="roomId === null" class="empty-state" role="alert">
            <span class="eyebrow">LET’S FIND YOUR ROOM</span>
            <h1>Something is out of place.</h1>
            <p>This room address is not valid.</p>
            <RouterLink class="button button-dark" :to="{ name: 'home', hash: '#rooms' }"
                >Explore our rooms</RouterLink
            >
        </div>
        <div v-else-if="isLoading" class="detail-loading" role="status">
            <span class="loading-spinner" aria-hidden="true"></span>
            <p>Preparing your quiet corner…</p>
        </div>
        <div v-else-if="errorMessage" class="empty-state" role="alert">
            <h1>A small pause.</h1>
            <p>{{ errorMessage }}</p>
            <button type="button" class="button button-dark" @click="loadRoom(roomId)">
                Try again
            </button>
        </div>
        <div v-else-if="isNotFound" class="empty-state">
            <span class="eyebrow">ANOTHER CORNER AWAITS</span>
            <h1>This room is not here.</h1>
            <p>Explore the collection to find a room that feels like you.</p>
            <RouterLink class="button button-dark" :to="{ name: 'home', hash: '#rooms' }"
                >Explore our rooms</RouterLink
            >
        </div>
        <template v-else-if="room">
            <header class="detail-heading">
                <div>
                    <p class="eyebrow">YOUR OWN LITTLE SEREIN</p>
                    <h1>{{ room.name }}</h1>
                    <p>{{ roomMood(room.name) }}</p>
                </div>
                <span class="detail-capacity"
                    >A quiet stay for up to<br /><strong
                        >{{ room.maxGuests }}
                        {{ room.maxGuests === 1 ? 'guest' : 'guests' }}</strong
                    ></span
                >
            </header>
            <div class="detail-layout">
                <div class="detail-editorial">
                    <figure class="detail-gallery">
                        <img
                            :src="roomImage(room.name).src"
                            :srcset="roomImage(room.name).srcset"
                            sizes="(max-width: 540px) calc(100vw - 40px), (max-width: 800px) calc(100vw - 64px), (max-width: 1100px) calc((100vw - 92px) * 0.6), (max-width: 1392px) calc((100vw - 157px) * 0.6), 741px"
                            :alt="`Illustrative ${room.name} with warm materials and natural light`"
                            width="1536"
                            :height="roomImage(room.name).height"
                            fetchpriority="high"
                        />
                        <figcaption>
                            A feeling of home, a little further from everyday. Room imagery is
                            illustrative.
                        </figcaption>
                    </figure>
                    <section class="detail-description">
                        <h2>About this room</h2>
                        <p>{{ room.description }}</p>
                        <p>
                            A space to set down your bags and settle into a different rhythm. Stay
                            in a little longer, head out a little later, and make the city your own.
                        </p>
                        <dl class="room-facts">
                            <div>
                                <dt>Your company</dt>
                                <dd>Up to {{ room.maxGuests }} guests</dd>
                            </div>
                            <div>
                                <dt>Payment</dt>
                                <dd>At the hotel</dd>
                            </div>
                            <div>
                                <dt>Your stay</dt>
                                <dd>1–4 rooms, 1–30 nights</dd>
                            </div>
                        </dl>
                    </section>
                </div>
                <aside class="stay-panel" aria-labelledby="stay-panel-title">
                    <p class="eyebrow">RESERVATIONS</p>
                    <h2 id="stay-panel-title">Check your dates</h2>
                    <p class="stay-starting">
                        From <strong>{{ formatVnd(room.pricePerNight) }} VND</strong> / night
                    </p>
                    <label class="room-detail-quantity">
                        Number of rooms
                        <select v-model.number="roomCount">
                            <option v-for="count in 4" :key="count" :value="count">
                                {{ count }} {{ count === 1 ? 'room' : 'rooms' }}
                            </option>
                        </select>
                    </label>
                    <StaySearchForm
                        :initial="initialStay"
                        :loading="isSearching"
                        compact
                        @search="checkStay"
                    />
                    <p v-if="isSearching" class="stay-feedback" role="status">
                        Checking every night of your stay…
                    </p>
                    <p
                        v-else-if="searchError"
                        class="stay-feedback stay-feedback-error"
                        role="alert"
                    >
                        {{ searchError }}
                    </p>
                    <div
                        v-else-if="selectedAvailability && result"
                        class="stay-result"
                        aria-live="polite"
                    >
                        <p class="availability-label">
                            {{
                                canReserve
                                    ? 'Available for your stay'
                                    : 'Availability for this room type'
                            }}
                        </p>
                        <p class="stay-result-dates">
                            {{ formatDate(result.stay.checkIn) }} —
                            {{ formatDate(result.stay.checkOut) }} · {{ result.stay.guests }} guests
                        </p>
                        <p v-if="roomCount > 1" class="stay-result-note">Nightly price per room</p>
                        <dl class="nightly-breakdown">
                            <div
                                v-for="night in selectedAvailability.nightlyRates"
                                :key="night.date"
                            >
                                <dt>{{ formatDate(night.date) }}</dt>
                                <dd>{{ formatVnd(night.pricePerNight) }} VND</dd>
                            </div>
                        </dl>
                        <div class="stay-total">
                            <span
                                >{{ result.stay.nights }}
                                {{ result.stay.nights === 1 ? 'night' : 'nights' }} ·
                                {{ roomCount }} {{ roomCount === 1 ? 'room' : 'rooms' }}</span
                            ><strong
                                >{{ formatVnd(selectedAvailability.roomSubtotal * roomCount) }}
                                <small>VND</small></strong
                            >
                        </div>
                        <p class="stay-result-note">
                            {{ selectedAvailability.availableRooms }}
                            {{ selectedAvailability.availableRooms === 1 ? 'room' : 'rooms' }}
                            available for these dates. Availability may change before confirmation.
                        </p>
                        <RouterLink
                            v-if="canReserve"
                            class="button button-dark checkout-submit"
                            :to="reserveLink"
                        >
                            {{
                                roomCount === 1
                                    ? 'Reserve this room'
                                    : 'Reserve ' + roomCount + ' rooms'
                            }}
                        </RouterLink>
                        <template v-else>
                            <p class="stay-result-note">
                                This room type cannot cover the full selection. Choose another room
                                count or mix room types.
                            </p>
                            <RouterLink v-if="roomCount > 1" class="text-link" :to="groupLink"
                                >Mix room types</RouterLink
                            >
                        </template>
                    </div>
                    <div v-else-if="hasSearched" class="stay-feedback">
                        <p>
                            This room is not available for your selected stay. Try another date or
                            explore the other rooms.
                        </p>
                        <RouterLink v-if="roomCount > 1" class="text-link" :to="groupLink"
                            >Mix room types</RouterLink
                        >
                    </div>
                    <RouterLink :to="compareLink" class="text-link compare-link"
                        >Compare all rooms</RouterLink
                    >
                    <p class="stay-panel-note">
                        Prices are in VND. Final terms are confirmed when you book.
                    </p>
                </aside>
            </div>
        </template>
    </main>
</template>

<style scoped>
.room-detail-quantity {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    margin-block: 0.75rem;
}
.room-detail-quantity select {
    min-height: 44px;
    padding: 0.4rem 0.75rem;
    border: 1px solid var(--line);
    background: var(--paper);
}
</style>
