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
import { courtyardImage } from '../../content/hotel';

const route = useRoute();
const router = useRouter();
const { rooms, isLoading, errorMessage, loadRooms } = useRoomTypes();
const { result, isSearching, searchError, hasSearched, search, clear } = useAvailability();
const initialStay = computed(() => stayFromQuery(route.query) ?? defaultStay());
const busy = computed(() => (hasSearched.value ? isSearching.value : isLoading.value));
const error = computed(() => (hasSearched.value ? searchError.value : errorMessage.value));
const carousel = ref<HTMLElement | null>(null);
const carouselFrame = ref<HTMLElement | null>(null);
const canScroll = ref(false);
const paused = ref(false);
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const reducedMotion = ref(motion.matches);

function scrollRooms(direction: -1 | 1) {
    const track = carousel.value;
    const card = track?.firstElementChild;
    if (!track || !card) return;
    const gap = Number.parseFloat(getComputedStyle(track).columnGap) || 0;
    const end = track.scrollWidth - track.clientWidth;
    const atEdge = direction === 1 ? track.scrollLeft >= end - 2 : track.scrollLeft <= 2;
    track.scrollTo({
        left: atEdge
            ? direction === 1
                ? 0
                : end
            : track.scrollLeft + direction * (card.getBoundingClientRect().width + gap),
        behavior: reducedMotion.value ? 'auto' : 'smooth',
    });
}
watch(
    carousel,
    (track, _previous, onCleanup) => {
        if (!track) return;
        const updateOverflow = () => {
            canScroll.value = track.scrollWidth > track.clientWidth + 2;
        };
        const resize = new ResizeObserver(updateOverflow);
        resize.observe(track);
        updateOverflow();
        let inView = false;
        const visibility = new IntersectionObserver(
            ([entry]) => {
                inView = Boolean(entry?.isIntersecting);
            },
            { threshold: 0.25 },
        );
        visibility.observe(track);
        const updateMotion = () => {
            reducedMotion.value = motion.matches;
        };
        motion.addEventListener('change', updateMotion);
        const timer = window.setInterval(() => {
            if (
                inView &&
                canScroll.value &&
                !paused.value &&
                !reducedMotion.value &&
                !document.hidden &&
                !carouselFrame.value?.matches(':hover, :focus-within')
            ) {
                scrollRooms(1);
            }
        }, 5500);
        onCleanup(() => {
            resize.disconnect();
            visibility.disconnect();
            motion.removeEventListener('change', updateMotion);
            window.clearInterval(timer);
        });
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
                        <h2 id="rooms-title">
                            {{ hasSearched ? 'Rooms for your dates' : 'Our rooms' }}
                        </h2>
                    </div>
                    <div class="room-carousel-tools">
                        <RouterLink class="text-link" :to="{ name: 'rooms' }"
                            >All rooms &amp; suites</RouterLink
                        >
                        <button
                            v-if="canScroll && !reducedMotion && !busy && !error"
                            class="carousel-playback"
                            type="button"
                            @click="paused = !paused"
                        >
                            {{ paused ? 'Play carousel' : 'Pause carousel' }}
                        </button>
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
                <div v-else ref="carouselFrame" class="carousel-frame">
                    <button
                        v-if="canScroll"
                        type="button"
                        class="carousel-arrow carousel-previous"
                        aria-label="Previous rooms"
                        @click="scrollRooms(-1)"
                    >
                        ‹
                    </button>
                    <div
                        ref="carousel"
                        class="room-carousel"
                        tabindex="0"
                        role="region"
                        aria-label="Room carousel"
                    >
                        <RoomCard
                            v-for="entry in visibleRooms"
                            :key="entry.room.id"
                            :room="entry.room"
                            :stay="result?.stay"
                            :stay-total="entry.total"
                            :available-rooms="entry.available"
                            compact
                        />
                    </div>
                    <button
                        v-if="canScroll"
                        type="button"
                        class="carousel-arrow carousel-next"
                        aria-label="Next rooms"
                        @click="scrollRooms(1)"
                    >
                        ›
                    </button>
                </div>
            </div>
        </section>

        <section id="our-story" class="home-amenities page-width" aria-labelledby="amenities-title">
            <header class="section-heading">
                <h2 id="amenities-title">Beyond your room</h2>
                <RouterLink class="text-link" :to="{ name: 'hotel-guide' }"
                    >Explore the hotel guide</RouterLink
                >
            </header>
            <div class="amenities-grid">
                <article class="pool-feature">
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
                    <RouterLink
                        :to="{ name: 'hotel-guide', hash: '#courtyard' }"
                        class="pool-feature-link"
                        >Courtyard &amp; pool <span aria-hidden="true">↗</span></RouterLink
                    >
                </article>
                <div class="service-links">
                    <article>
                        <h3>Before you arrive</h3>
                        <p>Find your confirmation, payment choice and cancellation terms.</p>
                        <RouterLink
                            class="text-link"
                            :to="{ name: 'hotel-guide', hash: '#arrival' }"
                            >Plan your arrival</RouterLink
                        >
                    </article>
                    <article id="the-neighbourhood">
                        <h3>Out in Saigon</h3>
                        <p>Start with the city centre, Bến Thành Market or a local coffee stop.</p>
                        <RouterLink
                            class="text-link"
                            :to="{ name: 'hotel-guide', hash: '#neighbourhood' }"
                            >Explore the neighbourhood</RouterLink
                        >
                    </article>
                </div>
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
.carousel-frame {
    position: relative;
    padding-inline: 1.5rem;
}
.carousel-playback {
    min-height: 44px;
    padding-inline: 0.65rem;
    color: var(--ink);
    font-size: 0.82rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
}
.carousel-arrow {
    position: absolute;
    z-index: 1;
    top: 34%;
    display: grid;
    width: 44px;
    height: 44px;
    place-items: center;
    border: 1px solid var(--line);
    border-radius: 50%;
    background: var(--paper);
    color: var(--ink);
    box-shadow: 0 2px 12px #18271b20;
    font-size: 1.75rem;
    line-height: 1;
}
.carousel-arrow:hover {
    background: var(--ink);
    color: var(--paper);
}
.carousel-previous {
    left: 0;
}
.carousel-next {
    right: 0;
}
.room-carousel {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: calc((100% - 2rem) / 3);
    gap: 1rem;
    overflow-x: auto;
    padding-block: 0.25rem 0.75rem;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
}
.room-carousel::-webkit-scrollbar {
    display: none;
}
.room-carousel > * {
    min-width: 0;
    scroll-snap-align: start;
}
.home-amenities {
    padding-block: clamp(1.75rem, 4vw, 4rem);
}
.amenities-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr);
    gap: clamp(1rem, 3vw, 2rem);
}
.pool-feature {
    position: relative;
    overflow: hidden;
    border-radius: 0.75rem;
}
.pool-feature img {
    width: 100%;
    height: 100%;
    aspect-ratio: 16 / 10;
    object-fit: cover;
}
.pool-feature-link {
    position: absolute;
    inset: auto 1rem 1rem;
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.8rem 1rem;
    background: var(--paper);
    color: var(--ink);
    border-radius: 0.5rem;
}
.service-links {
    display: grid;
    gap: 1rem;
}
.service-links article {
    padding: clamp(1rem, 3vw, 1.8rem);
    border: 1px solid var(--line);
    border-radius: 0.75rem;
}
.service-links h3 {
    margin-bottom: 0.35rem;
    font-size: 1.65rem;
}
.service-links a {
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
    .room-carousel-tools {
        margin-top: 0.75rem;
    }
}
</style>
