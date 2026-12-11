<script setup lang="ts">
import { nextTick, ref, watch, onMounted } from 'vue';
import { useGuestManagementAvailability } from '../../composables/useGuestManagementAvailability';
import { RouterLink, useRoute } from 'vue-router';

const menuOpen = ref(false);
const menuToggle = ref<HTMLButtonElement | null>(null);
async function closeMenu(): Promise<void> {
    menuOpen.value = false;
    await nextTick();
    menuToggle.value?.focus();
}
const guestManagement = useGuestManagementAvailability();
onMounted(() => {
    void guestManagement.load();
});
const route = useRoute();
watch(
    () => route.fullPath,
    () => {
        menuOpen.value = false;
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
                <RouterLink
                    v-if="guestManagement.status.value === 'enabled'"
                    :to="{ name: 'manage-booking' }"
                    >Your stay</RouterLink
                >
                <RouterLink :to="{ name: 'home', hash: '#rooms' }">Our rooms</RouterLink>
                <RouterLink :to="{ name: 'home', hash: '#our-story' }">The Serein way</RouterLink>
                <RouterLink :to="{ name: 'home', hash: '#the-neighbourhood' }"
                    >A little Saigon</RouterLink
                >
            </nav>
            <div class="header-actions">
                <span class="header-language" aria-label="Language: English">EN</span>
                <RouterLink
                    :to="{ name: 'home', hash: '#plan-stay' }"
                    class="button button-dark header-book"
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
            <RouterLink
                v-if="guestManagement.status.value === 'enabled'"
                :to="{ name: 'manage-booking' }"
                >Manage your stay</RouterLink
            >
            <RouterLink :to="{ name: 'home', hash: '#rooms' }">Our rooms</RouterLink>
            <RouterLink :to="{ name: 'home', hash: '#our-story' }">The Serein way</RouterLink>
            <RouterLink :to="{ name: 'home', hash: '#the-neighbourhood' }"
                >A little Saigon</RouterLink
            >
            <RouterLink :to="{ name: 'home', hash: '#plan-stay' }">Find your stay</RouterLink>
        </nav>
    </header>
</template>
