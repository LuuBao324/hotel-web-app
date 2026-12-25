<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';

import { RouterLink, useRoute } from 'vue-router';
import { roomCountFromQuery, stayFromQuery, staySearchParams } from '../../utils/stay';
import StaffIcon from '../ui/StaffIcon.vue';
import CartLink from './CartLink.vue';

const menuOpen = ref(false);
const menuToggle = ref<HTMLButtonElement | null>(null);
const accountMenu = ref<HTMLDetailsElement | null>(null);
async function closeMenu(): Promise<void> {
    menuOpen.value = false;
    await nextTick();
    menuToggle.value?.focus();
}
function closeAccount(): void {
    if (!accountMenu.value?.open) return;
    accountMenu.value.open = false;
    accountMenu.value.querySelector('summary')?.focus();
}
const route = useRoute();
const stayLink = computed(() => {
    const stay = stayFromQuery(route.query);
    return {
        name: 'stay-search',
        query: stay ? staySearchParams(stay, roomCountFromQuery(route.query.rooms, 1)) : {},
    };
});
watch(
    () => route.fullPath,
    () => {
        menuOpen.value = false;
        if (accountMenu.value) accountMenu.value.open = false;
    },
);
</script>

<template>
    <a class="skip-link" href="#main-content">Skip to content</a>
    <header class="site-header" @keydown.esc="menuOpen && closeMenu()">
        <div class="header-inner">
            <RouterLink :to="{ name: 'home' }" class="wordmark" aria-label="Serein Saigon home">
                serein<span class="wordmark-dot">.</span>
                <span class="wordmark-location">SAIGON</span>
            </RouterLink>
            <nav class="desktop-nav" aria-label="Main navigation">
                <RouterLink :to="{ name: 'rooms' }">Rooms &amp; suites</RouterLink>
                <RouterLink :to="{ name: 'hotel-services' }">Services</RouterLink>
                <RouterLink :to="{ name: 'hotel-guide' }">At the hotel</RouterLink>
            </nav>
            <div class="header-actions">
                <details
                    ref="accountMenu"
                    class="guest-account-menu"
                    @keydown.esc.stop="closeAccount"
                >
                    <summary aria-label="Account">
                        <svg
                            viewBox="0 0 24 24"
                            width="21"
                            height="21"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.6"
                            aria-hidden="true"
                        >
                            <circle cx="12" cy="8" r="3.25" />
                            <path
                                d="M5.5 20v-1.25a4.5 4.5 0 0 1 4.5-4.5h4a4.5 4.5 0 0 1 4.5 4.5V20"
                                stroke-linecap="round"
                            />
                        </svg>
                    </summary>
                    <div class="guest-account-links">
                        <RouterLink class="button button-dark" :to="{ name: 'guest-sign-in' }"
                            ><StaffIcon name="employees" /> Sign in</RouterLink
                        >
                        <RouterLink class="button button-outline" :to="{ name: 'my-reservations' }"
                            ><StaffIcon name="reservations" /> My reservations</RouterLink
                        >
                        <RouterLink class="button button-outline" :to="{ name: 'booking-email' }"
                            ><StaffIcon name="search" /> Find a booking</RouterLink
                        >
                    </div>
                </details>
                <CartLink />
                <RouterLink :to="stayLink" class="button button-dark header-book"
                    >Find your stay</RouterLink
                >
                <button
                    ref="menuToggle"
                    class="menu-toggle"
                    type="button"
                    :aria-expanded="menuOpen"
                    aria-controls="mobile-navigation"
                    :aria-label="menuOpen ? 'Close navigation' : 'Open navigation'"
                    @click="menuOpen = !menuOpen"
                >
                    <span :class="{ 'is-open': menuOpen }"></span
                    ><span :class="{ 'is-open': menuOpen }"></span>
                </button>
            </div>
        </div>
        <nav
            v-if="menuOpen"
            id="mobile-navigation"
            class="mobile-nav"
            aria-label="Mobile navigation"
            @click="menuOpen = false"
        >
            <RouterLink :to="{ name: 'rooms' }">Rooms &amp; suites</RouterLink>
            <RouterLink :to="{ name: 'hotel-services' }">Services</RouterLink>
            <RouterLink :to="{ name: 'hotel-guide' }">At the hotel</RouterLink>
            <RouterLink :to="stayLink">Find your stay</RouterLink>
        </nav>
    </header>
</template>

<style scoped>
.header-actions {
    gap: clamp(0.5rem, 1.5vw, 1.1rem);
}
@media (max-width: 540px) {
    .header-book {
        display: none;
    }
}
.guest-account-menu {
    position: relative;
}
.guest-account-menu summary {
    display: grid;
    place-items: center;
    min-width: 44px;
    min-height: 44px;
    border: 1px solid var(--line);
    border-radius: 50%;
    cursor: pointer;
    list-style: none;
}
.guest-account-menu summary::-webkit-details-marker {
    display: none;
}
.guest-account-menu[open] summary {
    background: #ecf0e8;
}
.guest-account-links {
    position: absolute;
    z-index: 5;
    inset-inline-end: 0;
    top: calc(100% + 0.45rem);
    display: grid;
    gap: 0.35rem;
    width: max-content;
    max-width: min(16rem, calc(100vw - 2rem));
    padding: 0.55rem;
    border: 1px solid var(--line);
    border-radius: 0.55rem;
    background: var(--paper);
    box-shadow: 0 0.4rem 1.3rem rgb(36 59 49 / 12%);
}
.guest-account-links a {
    min-height: 44px;
    padding: 0.55rem 0.8rem;
    justify-content: flex-start;
}
:is(.desktop-nav, .mobile-nav) a[aria-current='page'] {
    text-decoration: underline;
    text-underline-offset: 0.4em;
}
</style>
