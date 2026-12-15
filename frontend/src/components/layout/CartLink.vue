<script setup lang="ts">
import { computed } from 'vue';
import { useRoomCartStore } from '../../stores/room-cart';
import { cartPageLocation } from '../../utils/room-selection';

const cart = useRoomCartStore();
const count = computed(() => cart.draft?.rooms.length ?? 0);
</script>

<template>
    <RouterLink
        class="cart-link"
        :to="cartPageLocation(cart.draft)"
        :aria-label="`Room cart, ${count} ${count === 1 ? 'room' : 'rooms'} selected`"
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
    </RouterLink>
</template>

<style scoped>
.cart-link {
    position: relative;
    display: grid;
    width: 44px;
    height: 44px;
    place-items: center;
    border: 1px solid var(--line);
    border-radius: 50%;
    color: var(--ink);
}
.cart-link:is(:hover, :focus-visible, [aria-current='page']) {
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
    text-align: center;
}
</style>
