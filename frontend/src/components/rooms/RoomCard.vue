<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import type { RoomType } from '../../types/room';
import type { StayDetails } from '../../types/availability';
import { formatVnd, stayQueryParams } from '../../utils/stay';
import { roomImage } from '../../content/hotel';
import { publishedRoomFacts } from '../../utils/room-comparison';

const props = defineProps<{
    room: RoomType;
    stay?: StayDetails;
    stayTotal?: number;
    availableRooms?: number;
    compact?: boolean;
}>();
const features = computed(() => {
    const { size, beds } = publishedRoomFacts(props.room.description);
    const items = [
        {
            label: `${props.room.maxGuests} ${props.room.maxGuests === 1 ? 'guest' : 'guests'}`,
            path: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-6-7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm4-4a4 4 0 0 1 0 8',
        },
    ];
    if (size && beds) {
        items.push(
            { label: size, path: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6' },
            {
                label: beds,
                path: 'M3 18v-7m18 7v-7M3 15h18M5 15V7h14v8M5 11h14m-7-4v4',
            },
        );
    }
    return items;
});
const detailRoute = computed(() => ({
    name: 'room-detail',
    params: { id: props.room.id },
    query: props.stay ? stayQueryParams(props.stay) : {},
}));
</script>

<template>
    <article class="room-card">
        <div class="room-photo-link">
            <img
                :src="roomImage(room.name).src"
                :srcset="roomImage(room.name).srcset"
                sizes="(max-width: 540px) calc(100vw - 40px), (max-width: 800px) calc((100vw - 96px) / 2), (max-width: 1100px) calc((100vw - 108px) / 3), (max-width: 1392px) calc((100vw - 172px) / 3), 407px"
                :alt="`Illustrative interior for ${room.name}`"
                width="1536"
                :height="roomImage(room.name).height"
                loading="lazy"
                decoding="async"
            />
        </div>
        <div class="room-card-heading">
            <h3>
                <RouterLink :to="detailRoute">{{ room.name }}</RouterLink>
            </h3>
            <span class="room-availability" v-if="availableRooms !== undefined"
                >{{ availableRooms }} available</span
            >
        </div>
        <ul class="room-card-features" aria-label="Room features">
            <li v-for="feature in features" :key="feature.path">
                <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.6"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                >
                    <path :d="feature.path" />
                </svg>
                {{ feature.label }}
            </li>
        </ul>
        <p v-if="!compact" class="room-mood">{{ room.description }}</p>
        <div class="room-card-bottom">
            <p class="room-price">
                <span class="price-prefix">{{ stay ? 'Room subtotal' : 'From' }}</span><strong
                    >{{ formatVnd(stayTotal ?? room.pricePerNight) }} <span>VND</span></strong
                ><span class="price-period">{{
                    stay
                        ? `for ${stay.nights} ${stay.nights === 1 ? 'night' : 'nights'}`
                        : 'per night · dates may vary'
                }}</span>
            </p>
        </div>
        <slot />
    </article>
</template>

<style scoped>
.room-card h3 a {
    text-decoration: underline;
    text-underline-offset: 0.18em;
    text-decoration-color: var(--line);
}
.room-card h3 a:hover,
.room-card h3 a:focus-visible {
    text-decoration-color: currentColor;
}
.room-card-features {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 0.85rem;
    margin: 0.65rem clamp(12px, 1.6vw, 24px) 0;
    padding: 0;
    list-style: none;
    color: var(--muted);
    font-size: 0.82rem;
}
.room-card-features li {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
}
</style>
