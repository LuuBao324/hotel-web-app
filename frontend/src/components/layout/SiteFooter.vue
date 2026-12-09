<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { onMounted } from 'vue';
import { useGuestManagementAvailability } from '../../composables/useGuestManagementAvailability';
const guestManagement = useGuestManagementAvailability();
onMounted(() => {
    void guestManagement.load();
});
</script>

<template>
    <footer class="site-footer">
        <div class="footer-top page-width">
            <div class="footer-brand">
                <RouterLink :to="{ name: 'home' }" class="footer-wordmark">serein.</RouterLink>
                <p>A quieter side of Saigon.</p>
            </div>
            <div class="footer-address">
                <span class="eyebrow">OUR LITTLE CORNER</span>
                <p>Ho Chi Minh City<br />Vietnam</p>
            </div>
            <nav class="footer-nav" aria-label="Footer navigation">
                <RouterLink
                    v-if="guestManagement.status.value === 'enabled'"
                    :to="{ name: 'manage-booking' }"
                    >Manage your stay</RouterLink
                >
                <RouterLink :to="{ name: 'home', hash: '#rooms' }">Rooms &amp; suites</RouterLink>
                <RouterLink :to="{ name: 'home', hash: '#our-story' }">Our story</RouterLink>
                <RouterLink :to="{ name: 'home', hash: '#plan-stay' }">Plan a stay</RouterLink>
                <RouterLink :to="{ name: 'staff-login' }">Staff sign in</RouterLink>
            </nav>
        </div>
        <div class="footer-bottom page-width">
            <span>© {{ new Date().getFullYear() }} Serein Saigon.</span
            ><span>A fictional hotel concept. Imagery is illustrative.</span
            ><span>Made for slower days.</span>
        </div>
    </footer>
</template>
