<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import RoomCard from '../../components/rooms/RoomCard.vue';
import StaySearchForm from '../../components/rooms/StaySearchForm.vue';
import { useRoomTypes } from '../../composables/useRoomTypes';
import { useAvailability } from '../../composables/useAvailability';
import type { StayQuery } from '../../types/availability';
import { defaultStay, formatDate, stayFromQuery } from '../../utils/stay';
import { courtyardImage } from '../../content/hotel';

const route = useRoute();
const router = useRouter();
const { rooms, isLoading, errorMessage, loadRooms } = useRoomTypes();
const { result, isSearching, searchError, hasSearched, search, clear } = useAvailability();
const initialStay = computed(() => stayFromQuery(route.query) ?? defaultStay());
const busy = computed(() => (hasSearched.value ? isSearching.value : isLoading.value));
const error = computed(() => (hasSearched.value ? searchError.value : errorMessage.value));
const visibleRooms = computed(() => {
    if (!hasSearched.value)
        return rooms.value.map((room) => ({ room, total: undefined, available: undefined }));
    return (result.value?.data ?? []).map((entry) => ({
        room: { ...entry.roomType, pricePerNight: entry.nightlyRates[0]?.pricePerNight ?? 0 },
        total: entry.roomSubtotal,
        available: entry.availableRooms,
    }));
});

async function searchStay(query: StayQuery): Promise<void> {
    const current = stayFromQuery(route.query);
    if (current && JSON.stringify(current) === JSON.stringify(query)) {
        await search(query);
        return;
    }
    await router.replace({
        name: 'home',
        hash: '#rooms',
        query: { checkIn: query.checkIn, checkOut: query.checkOut, guests: String(query.guests) },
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
    () => [route.query.checkIn, route.query.checkOut, route.query.guests],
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
                <p class="eyebrow hero-eyebrow">AN UNHURRIED STAY IN THE HEART OF THE CITY</p>
                <h1 id="hero-title">A quieter side<br /><em>of Saigon.</em></h1>
                <p class="hero-description">
                    The city has its rhythm.<br />Here, you find your own.
                </p>
            </div>
            <div class="hero-location">
                <span class="location-cross" aria-hidden="true">+</span
                ><span>HO CHI MINH CITY<br />VIETNAM</span>
            </div>
            <span class="hero-caption">A little removed. Completely at home.</span>
        </section>

        <section id="plan-stay" class="booking-strip page-width" aria-label="Find your stay">
            <StaySearchForm :initial="initialStay" :loading="isSearching" @search="searchStay" />
            <div class="booking-notes">
                <span>Your stay, your pace.</span><span>Book directly · Pay at the hotel</span>
            </div>
        </section>

        <section id="our-story" class="intro-section page-width" aria-labelledby="intro-title">
            <div class="intro-side">
                <span class="eyebrow">THE SEREIN WAY</span
                ><svg class="botanical-mark" viewBox="0 0 150 175" fill="none" aria-hidden="true">
                    <g stroke="currentColor" stroke-width="1.1">
                        <path
                            d="M76 166C75 120 84 73 108 13M80 120C45 120 29 104 23 87C49 84 70 99 80 120ZM86 89C58 84 47 66 46 49C70 51 84 68 86 89ZM97 57C79 45 77 26 82 12C99 23 103 40 97 57ZM83 110C113 108 129 93 136 75C111 77 93 90 83 110ZM92 77C119 69 129 52 130 37C111 41 97 57 92 77ZM108 29C106 17 115 7 125 3C126 16 120 25 108 29Z"
                        />
                        <path d="M75 145C43 148 25 138 15 124C39 118 62 125 75 145Z" />
                    </g>
                </svg>
            </div>
            <div class="intro-main">
                <h2 id="intro-title">
                    Some places ask you to do more.<br /><em>We invite you to just be.</em>
                </h2>
                <div class="intro-copy">
                    <p>
                        Beyond the hum of Saigon, there is a softer rhythm. Morning light through
                        the trees. A familiar welcome. A room that feels like it was waiting for
                        you.
                    </p>
                    <p>
                        Serein is our idea of a city retreat: thoughtful spaces, a little greenery,
                        and the simple pleasure of taking your time.
                    </p>
                </div>
                <a class="text-link" href="#rooms">Find your quiet corner</a>
            </div>
        </section>

        <section id="rooms" class="rooms-section" aria-labelledby="rooms-title" :aria-busy="busy">
            <div class="page-width">
                <div class="section-heading">
                    <div>
                        <p class="eyebrow">ROOMS &amp; SUITES</p>
                        <h2 id="rooms-title">Room to <em>exhale.</em></h2>
                    </div>
                    <p class="section-heading-copy">
                        A considered collection of spaces.<br />All with a little room for you.
                    </p>
                </div>
                <div v-if="hasSearched" class="results-bar">
                    <p v-if="result">
                        <strong
                            >{{ formatDate(result.stay.checkIn) }} —
                            {{ formatDate(result.stay.checkOut) }}</strong
                        ><span
                            >{{ result.stay.nights }} nights · {{ result.stay.guests }}
                            {{ result.stay.guests === 1 ? 'guest' : 'guests' }} ·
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
                <div v-else class="room-grid">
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

        <section id="the-neighbourhood" class="slow-section" aria-labelledby="slow-title">
            <div class="slow-image">
                <img
                    :src="courtyardImage.src"
                    :srcset="courtyardImage.srcset"
                    sizes="(max-width: 540px) 100vw, 50vw"
                    alt="A quiet pool terrace framed by palms and warm stone"
                    width="1536"
                    height="1024"
                    loading="lazy"
                    decoding="async"
                /><span>THE SIMPLE PLEASURE OF STAYING A WHILE</span>
            </div>
            <div class="slow-content">
                <p class="eyebrow">A LITTLE SAIGON, A LITTLE STILLNESS</p>
                <h2 id="slow-title">Out into the city.<br /><em>Back to yourself.</em></h2>
                <p>
                    Wander without an itinerary. Find a new favourite coffee. Let an afternoon turn
                    into an evening. Then come back to somewhere that feels entirely your own.
                </p>
                <div class="slow-details">
                    <span>Slow mornings</span><span>City wanderings</span><span>Quiet returns</span>
                </div>
                <a class="text-link text-link-light" href="#plan-stay">Make time for a stay</a>
            </div>
        </section>

        <section class="closing-section page-width">
            <span class="eyebrow">STAY A LITTLE DIFFERENTLY</span>
            <h2>Less rush.<br /><em>More room for you.</em></h2>
            <a class="button button-dark" href="#plan-stay">Find your stay</a>
            <p>We’ll keep a quiet corner for you.</p>
        </section>
    </main>
</template>
