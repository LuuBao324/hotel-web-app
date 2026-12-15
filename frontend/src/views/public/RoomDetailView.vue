<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useRoomType } from '../../composables/useRoomType';
import { useAvailability } from '../../composables/useAvailability';
import StaySearchForm from '../../components/rooms/StaySearchForm.vue';
import { courtyardImage, roomImage } from '../../content/hotel';
import {
    defaultStay,
    formatDate,
    formatVnd,
    partyLabel,
    roomCountFromQuery,
    roomTypeIdFromQuery,
    stayFromQuery,
    stayQueryParams,
} from '../../utils/stay';
import type { StayQuery } from '../../types/availability';
import { fetchBookingPolicy, type BookingPolicy } from '../../services/bookings';

const route = useRoute();
const router = useRouter();
const roomId = computed(() => roomTypeIdFromQuery(route.params.id));
const roomCount = ref(roomCountFromQuery(route.query.rooms, 1));
const galleryIndex = ref(0);
const policy = ref<BookingPolicy | null>(null);
const { room, isLoading, isNotFound, errorMessage, loadRoom } = useRoomType();
const { result, isSearching, searchError, hasSearched, search, clear } = useAvailability();
const initialStay = computed(() => stayFromQuery(route.query) ?? defaultStay());
const gallery = computed(() => [
    { ...roomImage(room.value?.name ?? ''), label: 'Room interior' },
    { ...courtyardImage, label: 'Hotel courtyard' },
]);
const selectedPhoto = computed(() => gallery.value[galleryIndex.value]);
const resultsLink = computed(() =>
    route.query.from === 'results' && stayFromQuery(route.query)
        ? {
              ...groupLink.value,
              query: {
                  ...groupLink.value.query,
                  view: typeof route.query.view === 'string' ? route.query.view : 'room-1',
                  preferredRoom: route.query.preferredRoom,
              },
          }
        : null,
);
const selectedAvailability = computed(() =>
    result.value?.data.find((entry) => entry.roomType.id === roomId.value),
);
const canReserve = computed(() => {
    const option = selectedAvailability.value;
    return (
        !!option &&
        !!result.value &&
        result.value.stay.guests - (result.value.stay.children ?? 0) >= roomCount.value &&
        option.availableRooms >= roomCount.value &&
        option.roomType.maxGuests * roomCount.value >= result.value.stay.guests
    );
});
const groupLink = computed(() => ({
    name: 'booking',
    params: { id: 'group' },
    query: {
        ...stayQueryParams(initialStay.value),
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
const compareLink = computed(
    () =>
        resultsLink.value ??
        (result.value
            ? { ...groupLink.value, query: { ...groupLink.value.query, view: 'room-1' } }
            : { name: 'rooms' }),
);

watch(
    () => result.value?.stay.checkIn,
    (checkIn, _previous, onCleanup) => {
        policy.value = null;
        if (!checkIn) return;
        const controller = new AbortController();
        onCleanup(() => controller.abort());
        void fetchBookingPolicy(checkIn, controller.signal)
            .then((current) => {
                if (!controller.signal.aborted) policy.value = current;
            })
            .catch(() => {
                // Checkout loads the authoritative policy again before confirming.
            });
    },
);

watch(
    roomId,
    (id) => {
        galleryIndex.value = 0;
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
        route.query.children,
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
        query: { ...route.query, ...stayQueryParams(query) },
    });
}
</script>

<template>
    <main id="main-content" class="detail-page page-width">
        <nav class="breadcrumbs" aria-label="Breadcrumb">
            <RouterLink :to="{ name: 'home' }">Home</RouterLink><span aria-hidden="true">/</span
            ><RouterLink :to="{ name: 'rooms' }">Our rooms</RouterLink
            ><span v-if="room" aria-hidden="true">/</span
            ><span v-if="room" aria-current="page">{{ room.name }}</span>
        </nav>
        <RouterLink v-if="resultsLink" class="text-link back-to-results" :to="resultsLink">
            ← Back to room results
        </RouterLink>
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
                    <h1>{{ room.name }}</h1>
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
                    <figure class="detail-gallery room-visual">
                        <img
                            :src="selectedPhoto.src"
                            :srcset="selectedPhoto.srcset"
                            sizes="(max-width: 540px) calc(100vw - 40px), (max-width: 800px) calc(100vw - 64px), (max-width: 1100px) calc((100vw - 92px) * 0.6), (max-width: 1392px) calc((100vw - 157px) * 0.6), 741px"
                            :alt="
                                galleryIndex === 0
                                    ? `Illustrative interior of ${room.name}`
                                    : 'Illustrative Serein courtyard and pool'
                            "
                            width="1536"
                            :height="selectedPhoto.height"
                            fetchpriority="high"
                        />
                        <figcaption>{{ selectedPhoto.label }} · Illustrative images</figcaption>
                    </figure>
                    <div class="room-gallery-controls" role="group" aria-label="Room gallery">
                        <button
                            v-for="(photo, index) in gallery"
                            :key="photo.label"
                            type="button"
                            :aria-pressed="galleryIndex === index"
                            @click="galleryIndex = index"
                        >
                            <img :src="photo.src" alt="" width="100" height="68" loading="lazy" />
                            {{ photo.label }}
                        </button>
                    </div>
                    <section class="detail-description">
                        <h2>About this room</h2>
                        <p>{{ room.description }}</p>
                        <dl class="room-facts">
                            <div>
                                <dt>Occupancy</dt>
                                <dd>Up to {{ room.maxGuests }} guests</dd>
                            </div>
                            <div>
                                <dt>Location</dt>
                                <dd>Ho Chi Minh City</dd>
                            </div>
                            <div>
                                <dt>Your stay</dt>
                                <dd>1–4 rooms, 1–30 nights</dd>
                            </div>
                        </dl>
                        <RouterLink class="text-link" :to="{ name: 'hotel-guide' }"
                            >Explore hotel amenities</RouterLink
                        >
                        <details class="detail-terms">
                            <summary>Cancellation terms</summary>
                            <p>
                                {{
                                    policy?.terms ??
                                    'The current cancellation terms will be shown before you confirm.'
                                }}
                            </p>
                        </details>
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
                            {{ formatDate(result.stay.checkOut) }} ·
                            {{ partyLabel(result.stay.guests, result.stay.children) }}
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
                            v-if="resultsLink"
                            class="button button-dark checkout-submit"
                            :to="resultsLink"
                        >
                            Continue room selection
                        </RouterLink>
                        <RouterLink
                            v-else-if="canReserve"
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
.back-to-results {
    display: inline-block;
    margin-top: 0.5rem;
}
.room-visual img {
    width: 100%;
    aspect-ratio: 4 / 3;
    object-fit: cover;
}
.room-gallery-controls {
    display: flex;
    flex-wrap: wrap;
    gap: 0.65rem;
    margin-block: 0.8rem 1.5rem;
}
.room-gallery-controls button {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.35rem 0.65rem 0.35rem 0.35rem;
    border: 1px solid var(--line);
    border-radius: 0.4rem;
    font-size: 0.84rem;
}
.room-gallery-controls button[aria-pressed='true'] {
    background: #eef1e8;
    border-color: var(--olive);
}
.room-gallery-controls img {
    width: 3.3rem;
    height: 2.4rem;
    object-fit: cover;
    border-radius: 0.25rem;
}
.detail-terms {
    margin-top: 1rem;
    padding-block: 0.8rem;
    border-top: 1px solid var(--line);
}
.detail-terms summary {
    cursor: pointer;
    font-weight: 600;
}
.detail-terms p {
    margin-top: 0.5rem;
}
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
