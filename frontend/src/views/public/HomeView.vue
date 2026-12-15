<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import RoomCard from '../../components/rooms/RoomCard.vue';
import StaySearchForm from '../../components/rooms/StaySearchForm.vue';
import { useRoomTypes } from '../../composables/useRoomTypes';
import { useAvailability } from '../../composables/useAvailability';
import type { StayQuery } from '../../types/availability';
import {
    defaultStay,
    formatDate,
    partyLabel,
    roomCountFromQuery,
    stayFromQuery,
    stayQueryParams,
} from '../../utils/stay';
import { courtyardImage, roomImage } from '../../content/hotel';

const route = useRoute();
const router = useRouter();
const { rooms, isLoading, errorMessage, loadRooms } = useRoomTypes();
const { result, isSearching, searchError, hasSearched, search, clear } = useAvailability();
const initialStay = computed(() => stayFromQuery(route.query) ?? defaultStay());
const busy = computed(() => (hasSearched.value ? isSearching.value : isLoading.value));
const error = computed(() => (hasSearched.value ? searchError.value : errorMessage.value));
const carousel = ref<HTMLElement | null>(null);
const canScrollBack = ref(false);
const canScrollForward = ref(false);
const deluxeImage = roomImage('Deluxe');
const interiorPhotos = computed(() => {
    const unique = new Map<
        string,
        { image: ReturnType<typeof roomImage>; label: string; id: number }
    >();
    for (const room of rooms.value) {
        const image = roomImage(room.name);
        if (!unique.has(image.src)) unique.set(image.src, { image, label: room.name, id: room.id });
    }
    return [...unique.values()].slice(0, 3);
});
function updateCarousel() {
    const track = carousel.value;
    canScrollBack.value = Boolean(track && track.scrollLeft > 1);
    canScrollForward.value = Boolean(
        track && track.scrollWidth - track.clientWidth - track.scrollLeft > 1,
    );
}
function scrollRooms(direction: -1 | 1) {
    const track = carousel.value;
    const card = track?.firstElementChild;
    if (!track || !card) return;
    const gap = Number.parseFloat(getComputedStyle(track).columnGap) || 0;
    track.scrollBy({
        left: direction * (card.getBoundingClientRect().width + gap),
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
}
watch(
    carousel,
    (track, _previous, onCleanup) => {
        if (!track) return;
        const observer = new ResizeObserver(updateCarousel);
        observer.observe(track);
        updateCarousel();
        onCleanup(() => observer.disconnect());
    },
    { flush: 'post' },
);
const visibleRooms = computed(() => {
    if (!hasSearched.value)
        return rooms.value.map((room) => ({ room, total: undefined, available: undefined }));
    return (result.value?.data ?? []).map((entry) => ({
        room: { ...entry.roomType, pricePerNight: entry.nightlyRates[0]?.pricePerNight ?? 0 },
        total: entry.roomSubtotal,
        available: entry.availableRooms,
    }));
});

async function searchStay(query: StayQuery, roomCount: number): Promise<void> {
    await router.push({
        name: 'booking',
        params: { id: 'group' },
        query: {
            ...stayQueryParams(query),
            rooms: String(roomCount),
            view: 'room-1',
        },
    });
}

function browseRooms(): void {
    clear();
    void router.replace({ name: 'home', hash: '#rooms' });
    if (rooms.value.length === 0) void loadRooms(1);
}

function retry(): void {
    if (hasSearched.value) void search(stayFromQuery(route.query) ?? initialStay.value);
    else void loadRooms(1);
}

onMounted(() => {
    void loadRooms(1);
});

watch(
    () => [route.query.checkIn, route.query.checkOut, route.query.guests, route.query.children],
    () => {
        const stay = stayFromQuery(route.query);
        if (stay) void search(stay);
        else clear();
    },
    { immediate: true },
);
</script>

<template>
    <main id="main-content">
        <section class="hero" aria-labelledby="hero-title">
            <img
                class="hero-image"
                :src="courtyardImage.src"
                :srcset="courtyardImage.srcset"
                sizes="100vw"
                alt="Sunlight falling across a quiet tropical hotel courtyard and jade-green pool"
                width="1536"
                height="1024"
                fetchpriority="high"
            />
            <div class="hero-shade"></div>
            <div class="hero-content page-width">
                <p class="eyebrow hero-eyebrow">SEREIN SAIGON · VIETNAM</p>
                <h1 id="hero-title">A quieter side<br /><em>of Saigon.</em></h1>
                <p class="hero-description">A courtyard retreat in Ho Chi Minh City.</p>
            </div>
        </section>

        <section id="plan-stay" class="booking-strip page-width" aria-label="Find your stay">
            <StaySearchForm
                :initial="initialStay"
                :initial-room-count="roomCountFromQuery(route.query.rooms, 1)"
                @search="searchStay"
            />
            <div class="booking-notes">
                <span>Book directly · Pay at the hotel</span>
            </div>
        </section>

        <section id="rooms" class="rooms-section" aria-labelledby="rooms-title" :aria-busy="busy">
            <div class="page-width">
                <div class="section-heading">
                    <div>
                        <p class="eyebrow">ROOMS &amp; SUITES</p>
                        <h2 id="rooms-title">
                            {{ hasSearched ? 'Rooms for your dates' : 'Find your room' }}
                        </h2>
                    </div>
                    <div class="room-carousel-tools">
                        <RouterLink class="text-link" :to="{ name: 'rooms' }"
                            >All rooms &amp; suites</RouterLink
                        >
                        <template v-if="canScrollBack || canScrollForward">
                            <button
                                type="button"
                                class="button button-outline carousel-arrow"
                                aria-label="Previous rooms"
                                :disabled="!canScrollBack"
                                @click="scrollRooms(-1)"
                            >
                                ←
                            </button>
                            <button
                                type="button"
                                class="button button-outline carousel-arrow"
                                aria-label="Next rooms"
                                :disabled="!canScrollForward"
                                @click="scrollRooms(1)"
                            >
                                →
                            </button>
                        </template>
                    </div>
                </div>
                <div v-if="hasSearched" class="results-bar">
                    <p v-if="result">
                        <strong
                            >{{ formatDate(result.stay.checkIn) }} —
                            {{ formatDate(result.stay.checkOut) }}</strong
                        ><span
                            >{{ result.stay.nights }} nights ·
                            {{ partyLabel(result.stay.guests, result.stay.children) }} ·
                            {{ result.data.length }}
                            {{ result.data.length === 1 ? 'room type' : 'room types' }}</span
                        >
                    </p>
                    <p v-else>{{ busy ? 'Finding your quiet corner…' : 'Your selected stay' }}</p>
                    <button class="text-link" type="button" @click="browseRooms">
                        Show all rooms
                    </button>
                </div>
                <div v-if="busy" class="room-grid" role="status" aria-label="Loading rooms">
                    <div v-for="item in 3" :key="item" class="room-skeleton">
                        <div></div>
                        <span></span><span></span>
                    </div>
                    <span class="visually-hidden">{{
                        hasSearched ? 'Checking availability for your stay.' : 'Loading our rooms.'
                    }}</span>
                </div>
                <div v-else-if="error" class="empty-state" role="alert">
                    <span class="eyebrow">LET’S TRY THAT AGAIN</span>
                    <h3>A small pause.</h3>
                    <p>{{ error }}</p>
                    <button class="button button-dark" type="button" @click="retry">
                        Try again
                    </button>
                </div>
                <div v-else-if="visibleRooms.length === 0" class="empty-state">
                    <template v-if="hasSearched">
                        <span class="eyebrow">A DIFFERENT DAY, PERHAPS?</span>
                        <h3>A little change of plans.</h3>
                        <p>No rooms match this stay. Try another date or a smaller party.</p>
                        <a href="#plan-stay" class="button button-dark">Change your dates</a>
                    </template>
                    <template v-else>
                        <h3>Our rooms are not listed yet.</h3>
                        <p>Please check again shortly for our available room types.</p>
                        <button type="button" class="button button-dark" @click="retry">
                            Refresh rooms
                        </button>
                    </template>
                </div>
                <div
                    v-else
                    ref="carousel"
                    class="room-carousel"
                    tabindex="0"
                    role="region"
                    aria-label="Room carousel"
                    @scroll.passive="updateCarousel"
                >
                    <RoomCard
                        v-for="entry in visibleRooms"
                        :key="entry.room.id"
                        :room="entry.room"
                        :stay="result?.stay"
                        :stay-total="entry.total"
                        :available-rooms="entry.available"
                    />
                </div>
                <p class="room-section-note">
                    A room for the whole stay. A price for every night. Always in VND.
                </p>
            </div>
        </section>

        <section
            v-if="interiorPhotos.length"
            class="home-gallery page-width"
            aria-labelledby="inside-title"
        >
            <header class="section-heading">
                <h2 id="inside-title">Inside Serein</h2>
                <RouterLink class="text-link" :to="{ name: 'rooms' }">Find your room</RouterLink>
            </header>
            <div class="interior-tiles">
                <RouterLink
                    v-for="{ image, label, id } in interiorPhotos"
                    :key="id"
                    :to="{ name: 'room-detail', params: { id } }"
                >
                    <img
                        :src="image.src"
                        :srcset="image.srcset"
                        sizes="(max-width: 640px) 48vw, 33vw"
                        :alt="`Illustrative interior of ${label}`"
                        width="1536"
                        :height="image.height"
                        loading="lazy"
                        decoding="async"
                    />
                    <span>{{ label }}</span>
                </RouterLink>
            </div>
        </section>

        <section id="our-story" class="home-amenities page-width" aria-labelledby="amenities-title">
            <header class="section-heading">
                <h2 id="amenities-title">At the hotel</h2>
                <RouterLink class="text-link" :to="{ name: 'hotel-guide' }"
                    >Explore the hotel guide</RouterLink
                >
            </header>
            <div id="the-neighbourhood" class="amenities-grid">
                <article>
                    <img
                        :src="courtyardImage.src"
                        :srcset="courtyardImage.srcset"
                        sizes="(max-width: 640px) 100vw, 50vw"
                        alt="Pool terrace shaded by courtyard palms"
                        width="1536"
                        :height="courtyardImage.height"
                        loading="lazy"
                        decoding="async"
                    />
                    <h3>Courtyard &amp; pool</h3>
                    <p>A palm-lined terrace for a break between outings.</p>
                </article>
                <article>
                    <img
                        :src="deluxeImage.src"
                        :srcset="deluxeImage.srcset"
                        sizes="(max-width: 640px) 100vw, 50vw"
                        alt="Warm wood and soft lighting in a Serein guest room"
                        width="1536"
                        :height="deluxeImage.height"
                        loading="lazy"
                        decoding="async"
                    />
                    <h3>Room comforts</h3>
                    <p>Compare beds, room sizes and seating across the collection.</p>
                    <RouterLink class="text-link" :to="{ name: 'rooms' }"
                        >Compare room features</RouterLink
                    >
                </article>
            </div>
        </section>
    </main>
</template>

<style scoped>
.room-carousel-tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.6rem;
}
.carousel-arrow {
    min-width: 44px;
    min-height: 44px;
    padding: 0.4rem;
    font-size: 1.2rem;
}
.room-carousel {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: calc((100% - 2rem) / 3);
    gap: 1rem;
    overflow-x: auto;
    padding-block: 0.25rem 0.75rem;
    scroll-snap-type: x mandatory;
}
.room-carousel > * {
    min-width: 0;
    scroll-snap-align: start;
}
.home-amenities {
    padding-block: clamp(1.75rem, 4vw, 4rem);
}
.home-gallery {
    padding-top: clamp(2.25rem, 6vw, 5rem);
}
.interior-tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: clamp(0.65rem, 2vw, 1.25rem);
}
.interior-tiles a {
    display: block;
    min-width: 0;
}
.interior-tiles img {
    aspect-ratio: 4 / 3;
    width: 100%;
    object-fit: cover;
    border-radius: 0.5rem;
}
.interior-tiles span {
    display: block;
    margin-top: 0.55rem;
}
.interior-tiles a:hover span,
.interior-tiles a:focus-visible span {
    text-decoration: underline;
    text-underline-offset: 0.25em;
}
.amenities-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: clamp(1rem, 3vw, 2rem);
}
.amenities-grid img {
    width: 100%;
    aspect-ratio: 16 / 10;
    object-fit: cover;
}
.amenities-grid h3 {
    margin-top: 0.85rem;
    font-size: 1.75rem;
}
.amenities-grid a {
    display: inline-block;
    margin-top: 0.65rem;
}
@media (max-width: 950px) {
    .room-carousel {
        grid-auto-columns: calc((100% - 1rem) / 2);
    }
}
@media (max-width: 640px) {
    .room-carousel {
        grid-auto-columns: 88%;
    }
    .amenities-grid {
        grid-template-columns: minmax(0, 1fr);
    }
    .interior-tiles {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .room-carousel-tools {
        margin-top: 0.75rem;
    }
}
</style>
