<script setup lang="ts">
import { computed, onScopeDispose, shallowRef, ref } from 'vue';
import { useRouter } from 'vue-router';
import StaySearchForm from '../../components/rooms/StaySearchForm.vue';
import { useRoomCartStore } from '../../stores/room-cart';
import { fetchAvailability } from '../../services/availability';
import { roomImage } from '../../content/hotel';
import type { AvailableRoom, StayQuery } from '../../types/availability';
import { formatVnd, partyLabel } from '../../utils/stay';
import {
    cartPageLocation,
    planExtraRoom,
    validRoomSelection,
    type RoomCartDraft,
} from '../../utils/room-selection';

const router = useRouter();
const cart = useRoomCartStore();
const initial = computed(
    () =>
        cart.draft && {
            checkIn: cart.draft.stay.checkIn,
            checkOut: cart.draft.stay.checkOut,
            guests: 1,
            children: 0,
        },
);
const result = shallowRef<{
    base: RoomCartDraft;
    proposed: RoomCartDraft;
    party: StayQuery;
    options: AvailableRoom[];
}>();
const loading = ref(false);
const error = ref('');
let active: AbortController | undefined;
onScopeDispose(() => active?.abort());

function clearQuote() {
    active?.abort();
    loading.value = false;
    result.value = undefined;
    error.value = '';
}

async function search(party: StayQuery) {
    active?.abort();
    const base = cart.draft;
    if (!base || cart.locked) return;
    result.value = undefined;
    error.value = '';
    const proposed = planExtraRoom(base, party);
    if (!proposed) {
        error.value = 'Select up to four rooms and 20 guests per booking.';
        return;
    }
    const request = new AbortController();
    active = request;
    loading.value = true;
    try {
        const { data } = await fetchAvailability(proposed.stay, request.signal, proposed.roomCount);
        if (request.signal.aborted || cart.draft !== base) return;
        const options = data.filter(({ roomType }) => {
            const rooms = [
                ...proposed.rooms,
                { roomTypeId: roomType.id, guests: party.guests, children: party.children ?? 0 },
            ];
            return validRoomSelection(data, { ...proposed, rooms }).length === rooms.length;
        });
        result.value = { base, proposed, party, options };
    } catch (failure) {
        if (!request.signal.aborted)
            error.value =
                failure instanceof Error ? failure.message : 'Could not check room availability.';
    } finally {
        if (active === request) loading.value = false;
    }
}

function addRoom(roomTypeId: number) {
    const quote = result.value;
    if (
        cart.locked ||
        !quote ||
        cart.draft !== quote.base ||
        !quote.options.some(({ roomType }) => roomType.id === roomTypeId)
    )
        return;
    const { guests, children } = quote.party;
    const draft = {
        ...quote.proposed,
        rooms: [...quote.proposed.rooms, { roomTypeId, guests, children: children ?? 0 }],
    };
    cart.save(draft);
    void router.push(cartPageLocation(draft));
}
</script>

<template>
    <main id="main-content" class="page-width add-room-page">
        <header>
            <RouterLink class="button button-outline" :to="cartPageLocation(cart.draft)"
                >Back to cart</RouterLink
            >
            <h1>{{ cart.draft ? `Add room ${cart.draft.rooms.length + 1}` : 'Add a room' }}</h1>
        </header>
        <template
            v-if="
                initial &&
                cart.draft &&
                cart.draft.rooms.length === cart.draft.roomCount &&
                cart.draft.roomCount < 4 &&
                !cart.locked
            "
        >
            <p>
                Choose adults and children for this room. Dates apply to all rooms in this booking.
            </p>
            <StaySearchForm
                :initial="initial"
                :loading="loading"
                @search="search"
                @criteria-change="clearQuote"
            />
            <p v-if="error" role="alert">{{ error }}</p>
            <section v-if="result" aria-labelledby="extra-room-results">
                <h2 id="extra-room-results">Available rooms</h2>
                <p>{{ partyLabel(result.party.guests, result.party.children) }} in the new room</p>
                <p v-if="!result.options.length" role="status">
                    No room fits with your current selection for these dates. Your cart is
                    unchanged.
                </p>
                <ul v-else class="extra-room-list">
                    <li v-for="option in result.options" :key="option.roomType.id">
                        <img
                            :src="roomImage(option.roomType.name).src"
                            alt=""
                            width="160"
                            height="110"
                            loading="lazy"
                        />
                        <div>
                            <h3>{{ option.roomType.name }}</h3>
                            <p>Up to {{ option.roomType.maxGuests }} guests</p>
                            <strong>{{ formatVnd(option.roomSubtotal) }} VND for the stay</strong>
                        </div>
                        <button
                            type="button"
                            class="button button-dark"
                            @click="addRoom(option.roomType.id)"
                        >
                            Select {{ option.roomType.name }}
                        </button>
                    </li>
                </ul>
            </section>
        </template>
        <p v-else>Complete your current room selection before adding another room.</p>
    </main>
</template>

<style scoped>
.add-room-page {
    padding-block: clamp(1.5rem, 5vw, 4rem);
}
.add-room-page h1 {
    font-size: clamp(2.75rem, 6vw, 4.5rem);
}
.add-room-page h2 {
    font-size: 2rem;
}
.add-room-page header,
.add-room-page .stay-search,
.extra-room-list {
    margin-block: 1rem;
}
.extra-room-list {
    display: grid;
    gap: 0.75rem;
    padding: 0;
    list-style: none;
}
.extra-room-list li {
    display: grid;
    grid-template-columns: minmax(5rem, 8rem) minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.75rem 1rem;
    padding: 0.75rem;
    border: 1px solid var(--line);
    border-radius: 0.75rem;
}
.extra-room-list img {
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 11;
    object-fit: cover;
    border-radius: 0.45rem;
}
@media (max-width: 620px) {
    .extra-room-list li {
        grid-template-columns: 6rem minmax(0, 1fr);
    }
    .extra-room-list .button {
        grid-column: 1 / -1;
    }
}
</style>
