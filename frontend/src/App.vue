<script setup lang="ts">
import { ref } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import SiteHeader from './components/layout/SiteHeader.vue';
import SiteFooter from './components/layout/SiteFooter.vue';
import GuestChat from './components/chat/GuestChat.vue';
import { navigating } from './router';
const route = useRoute();
const ready = ref(false);
void useRouter()
    .isReady()
    .then(() => {
        ready.value = true;
    });
</script>

<template>
    <template v-if="route.name || ready">
        <div v-if="navigating" class="route-progress" role="status">
            <span class="visually-hidden">Loading page…</span>
        </div>
        <SiteHeader v-if="!route.meta.staffArea" />
        <RouterView
            :key="
                route.name === 'my-reservations' ||
                route.name === 'guest-sign-in' ||
                route.name === 'owned-reservation' ||
                route.name === 'room-cart' ||
                route.name === 'staff-room-night-report' ||
                route.name === 'staff-payment-report' ||
                route.name === 'booking'
                    ? route.path
                    : undefined
            "
        />
        <SiteFooter v-if="!route.meta.staffArea" />
        <GuestChat v-if="!route.meta.staffArea" />
    </template>
    <main v-else id="main-content" class="app-starting" role="status">
        <span class="loading-spinner" aria-hidden="true"></span>
        <p>Preparing your visit…</p>
    </main>
</template>
