<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useRoomCartStore } from '../../stores/room-cart';
import { fetchAvailability } from '../../services/availability';
import type { AvailableRoom } from '../../types/availability';
import { formatDate, formatVnd, partyLabel } from '../../utils/stay';
import { roomCartKey, roomCartLocation, validRoomSelection } from '../../utils/room-selection';

const cart = useRoomCartStore();
const route = useRoute();
const trigger = ref<HTMLButtonElement>();
const dialog = ref<HTMLDialogElement>();
const closeButton = ref<HTMLButtonElement>();
const opened = ref(false);
const quote = ref<AvailableRoom[] | null>(null);
const loading = ref(false);
const failed = ref(false);
const refresh = ref(0);
const count = computed(() => cart.draft?.rooms.length ?? 0);
const criteria = computed(() => cart.draft && roomCartKey(cart.draft));
const validCount = computed(() =>
    cart.draft && quote.value ? validRoomSelection(quote.value, cart.draft).length : 0,
);
const rowQuotes = computed(
    () =>
        cart.draft?.rooms.map(({ roomTypeId }) =>
            quote.value?.find(({ roomType }) => roomType.id === roomTypeId),
        ) ?? [],
);
const total = computed(() =>
    rowQuotes.value.reduce((amount, row) => amount + BigInt(row?.roomSubtotal ?? 0), 0n),
);
const ready = computed(
    () =>
        cart.draft &&
        validCount.value === cart.draft.roomCount &&
        count.value === cart.draft.roomCount,
);
const nextSlot = computed(() => Math.min(validCount.value + 1, cart.draft?.roomCount ?? 1));

function openCart() {
    if (!dialog.value || dialog.value.open) return;
    const header = trigger.value?.closest('header');
    dialog.value.style.setProperty(
        '--cart-top',
        `${Math.round(header?.getBoundingClientRect().bottom ?? 0) + 8}px`,
    );
    dialog.value.showModal();
    closeButton.value?.focus();
    opened.value = true;
}

function closeCart(restoreFocus = true) {
    opened.value = false;
    dialog.value?.close();
    if (restoreFocus) trigger.value?.focus();
}

function wrapTab(event: KeyboardEvent) {
    const controls = dialog.value?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), select:not([disabled]), a[href]',
    );
    const first = controls?.[0];
    const last = controls?.[controls.length - 1];
    if (!first || !last) return;
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
    }
}

function choices(position: number) {
    const draft = cart.draft;
    const options = quote.value;
    const current = draft?.rooms[position];
    if (!draft || !options || !current) return [];
    return options.filter(({ roomType }) => {
        const rooms = draft.rooms.map((room, index) =>
            index === position ? { ...room, roomTypeId: roomType.id } : room,
        );
        return validRoomSelection(options, { ...draft, rooms }).length === rooms.length;
    });
}

function changeRoom(position: number, roomId: number) {
    const draft = cart.draft;
    if (!draft || cart.locked || !choices(position).some(({ roomType }) => roomType.id === roomId))
        return;
    cart.save({
        ...draft,
        rooms: draft.rooms.map((room, index) =>
            index === position ? { ...room, roomTypeId: roomId } : room,
        ),
    });
}

async function removeRoom(position: number) {
    const draft = cart.draft;
    if (!draft || cart.locked) return;
    cart.save({ ...draft, rooms: draft.rooms.filter((_, index) => index !== position) });
    await nextTick();
    const remaining = dialog.value?.querySelectorAll<HTMLButtonElement>('[data-remove-room]');
    (remaining?.[Math.min(position, count.value - 1)] ?? closeButton.value)?.focus();
}

watch([opened, criteria, refresh], async ([isOpen], _previous, onCleanup) => {
    quote.value = null;
    failed.value = false;
    loading.value = false;
    const draft = cart.draft;
    if (!isOpen || !draft?.rooms.length) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    loading.value = true;
    try {
        quote.value = (
            await fetchAvailability(draft.stay, controller.signal, draft.roomCount)
        ).data;
    } catch {
        if (!controller.signal.aborted) failed.value = true;
    } finally {
        if (!controller.signal.aborted) loading.value = false;
    }
});
watch(
    () => route.fullPath,
    () => {
        if (opened.value) closeCart(false);
    },
);
</script>

<template>
    <button
        ref="trigger"
        class="cart-trigger"
        type="button"
        aria-label="Room cart"
        aria-haspopup="dialog"
        aria-controls="header-room-cart"
        :aria-expanded="opened"
        @click="openCart"
    >
        <svg
            viewBox="0 0 24 24"
            width="21"
            height="21"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
        >
            <path d="M2.5 4h2.8l2.3 11h11.5l2.1-8H6" />
            <circle cx="9.5" cy="20" r="1" />
            <circle cx="17.5" cy="20" r="1" />
        </svg>
        <span v-if="count" class="cart-count" aria-hidden="true">{{ count }}</span>
    </button>
    <span class="visually-hidden" role="status" aria-atomic="true"
        >Room cart: {{ count }} {{ count === 1 ? 'room selected' : 'rooms selected' }}.</span
    >
    <dialog
        id="header-room-cart"
        ref="dialog"
        class="cart-popover"
        aria-labelledby="room-cart-title"
        @cancel.prevent="closeCart()"
        @keydown.tab="wrapTab"
        @click.self="closeCart()"
    >
        <div class="cart-content">
            <div class="cart-heading">
                <h2 id="room-cart-title">Your room cart</h2>
                <button
                    ref="closeButton"
                    class="cart-close"
                    type="button"
                    aria-label="Close room cart"
                    @click="closeCart()"
                >
                    <svg
                        viewBox="0 0 24 24"
                        width="20"
                        height="20"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.6"
                        aria-hidden="true"
                    >
                        <path d="m6 6 12 12M18 6 6 18" />
                    </svg>
                </button>
            </div>
            <template v-if="cart.draft && count">
                <p class="cart-meta">
                    {{ formatDate(cart.draft.stay.checkIn) }} –
                    {{ formatDate(cart.draft.stay.checkOut, true) }} ·
                    {{ partyLabel(cart.draft.stay.guests, cart.draft.stay.children) }}
                </p>
                <p class="cart-progress">
                    {{ count }} of {{ cart.draft.roomCount }} rooms selected
                </p>
                <p v-if="loading" role="status">Checking current rates…</p>
                <p v-if="failed" role="alert">
                    We couldn’t refresh these rates.
                    <button class="text-link" type="button" @click="refresh++">Retry</button>
                </p>
                <p v-if="quote && validCount < count" role="status">
                    Review your rooms before checkout. Availability or occupancy has changed.
                </p>
                <p v-if="cart.locked" role="status">
                    Finish your current booking request before editing the cart.
                </p>
                <ol class="cart-rows">
                    <li v-for="(room, position) in cart.draft.rooms" :key="position">
                        <label :for="`cart-room-${position}`"
                            >Room {{ position + 1 }} · {{ partyLabel(room.guests) }}</label
                        >
                        <select
                            :id="`cart-room-${position}`"
                            :value="room.roomTypeId"
                            :disabled="cart.locked || !quote || choices(position).length === 0"
                            @change="
                                changeRoom(
                                    position,
                                    Number(($event.target as HTMLSelectElement).value),
                                )
                            "
                        >
                            <option
                                v-if="
                                    !choices(position).some(
                                        ({ roomType }) => roomType.id === room.roomTypeId,
                                    )
                                "
                                :value="room.roomTypeId"
                            >
                                {{
                                    rowQuotes[position]?.roomType.name ??
                                    (quote ? 'Unavailable selection' : 'Selected room')
                                }}
                            </option>
                            <option
                                v-for="option in choices(position)"
                                :key="option.roomType.id"
                                :value="option.roomType.id"
                            >
                                {{ option.roomType.name }}
                            </option>
                        </select>
                        <div class="cart-line-actions">
                            <strong v-if="rowQuotes[position]"
                                >{{ formatVnd(rowQuotes[position].roomSubtotal) }} VND</strong
                            >
                            <button
                                type="button"
                                class="cart-remove"
                                :aria-label="`Remove room ${position + 1}`"
                                :disabled="cart.locked"
                                data-remove-room
                                @click="removeRoom(position)"
                            >
                                Remove
                            </button>
                        </div>
                    </li>
                </ol>
                <div v-if="quote && validCount === count" class="cart-total">
                    <span>Estimated subtotal</span><strong>{{ formatVnd(total) }} VND</strong>
                </div>
                <RouterLink
                    v-if="ready && !cart.locked"
                    :to="roomCartLocation(cart.draft, 'checkout')"
                    class="button button-dark cart-action"
                    @click="closeCart()"
                    >Continue to checkout</RouterLink
                >
                <RouterLink
                    v-else-if="!cart.locked"
                    :to="roomCartLocation(cart.draft, `room-${nextSlot}`)"
                    class="button button-dark cart-action"
                    @click="closeCart()"
                    >{{
                        quote && validCount === count && count < cart.draft.roomCount
                            ? 'Choose next room'
                            : 'Review room selection'
                    }}</RouterLink
                >
            </template>
            <template v-else>
                <p class="cart-meta">Your cart is empty.</p>
                <RouterLink
                    class="button button-dark cart-action"
                    :to="
                        cart.draft
                            ? roomCartLocation(cart.draft, 'room-1')
                            : { name: 'stay-search' }
                    "
                    @click="closeCart()"
                    >Find rooms</RouterLink
                >
            </template>
        </div>
    </dialog>
</template>

<style scoped>
.cart-trigger,
.cart-close {
    position: relative;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border: 1px solid var(--line);
    border-radius: 50%;
    background: var(--paper);
    color: var(--ink);
}
.cart-trigger:hover,
.cart-close:hover {
    border-color: var(--olive);
}
.cart-count {
    position: absolute;
    top: -4px;
    right: -5px;
    min-width: 1.25rem;
    padding: 0.1rem 0.3rem;
    border-radius: 1rem;
    background: var(--olive);
    color: white;
    font-size: 0.75rem;
    line-height: 1.25;
}
.cart-popover {
    position: fixed;
    inset: var(--cart-top, 5rem) max(1rem, calc((100vw - 1400px) / 2)) auto auto;
    width: min(26rem, calc(100vw - 2rem));
    max-height: calc(100dvh - var(--cart-top, 5rem) - 1rem);
    margin: 0;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: 0.85rem;
    background: var(--paper);
    color: var(--ink);
    box-shadow: 0 1rem 3rem rgb(36 59 49 / 20%);
}
.cart-popover::backdrop {
    background: rgb(26 40 32 / 20%);
}
.cart-content {
    padding: 1rem;
}
.cart-heading,
.cart-line-actions,
.cart-total {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.5rem;
}
.cart-heading h2 {
    font-size: 1.6rem;
}
.cart-meta {
    color: var(--muted);
}
.cart-progress {
    font-weight: 600;
    margin-block: 0.5rem;
}
.cart-rows {
    margin-block: 0.75rem;
    padding: 0;
    list-style: none;
}
.cart-rows li {
    border-top: 1px solid var(--line);
    padding-block: 0.75rem 0.2rem;
}
.cart-rows label,
.cart-rows select {
    display: block;
}
.cart-rows select {
    width: 100%;
    min-height: 44px;
    margin-block: 0.3rem;
    padding-inline: 0.5rem;
    border: 1px solid var(--line);
    border-radius: 0.4rem;
    background: var(--paper);
}
.cart-remove {
    margin-left: auto;
    min-height: 44px;
    padding-inline: 0.55rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
}
.cart-total {
    padding-block: 0.75rem;
    border-top: 1px solid var(--line);
}
.cart-action {
    margin-top: 0.5rem;
    width: 100%;
}
</style>
