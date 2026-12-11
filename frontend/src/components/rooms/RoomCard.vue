<script setup lang="ts">
import { RouterLink } from 'vue-router';
import type { RoomType } from '../../types/room';
import type { StayDetails } from '../../types/availability';
import { formatVnd } from '../../utils/stay';
import { roomImage, roomMood } from '../../content/hotel';

defineProps<{ room: RoomType; stay?: StayDetails; stayTotal?: number; availableRooms?: number }>();
</script>

<template>
    <article class="room-card">
        <RouterLink
            class="room-photo-link"
            :to="{
                name: 'room-detail',
                params: { id: room.id },
                query: stay
                    ? {
                          checkIn: stay.checkIn,
                          checkOut: stay.checkOut,
                          guests: String(stay.guests),
                      }
                    : {},
            }"
            :aria-label="`Explore ${room.name}`"
        >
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
            <span class="room-photo-label"
                >{{ room.maxGuests }} {{ room.maxGuests === 1 ? 'guest' : 'guests' }} maximum</span
            >
        </RouterLink>
        <div class="room-card-heading">
            <h3>{{ room.name }}</h3>
            <span class="room-availability" v-if="availableRooms !== undefined"
                >{{ availableRooms }} available</span
            >
        </div>
        <p class="room-mood">{{ roomMood(room.name) }}</p>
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
            <RouterLink
                class="text-link"
                :aria-label="`Explore ${room.name}`"
                :to="{
                    name: 'room-detail',
                    params: { id: room.id },
                    query: stay
                        ? {
                              checkIn: stay.checkIn,
                              checkOut: stay.checkOut,
                              guests: String(stay.guests),
                          }
                        : {},
                }"
                >Explore room</RouterLink
            >
        </div>
    </article>
</template>
