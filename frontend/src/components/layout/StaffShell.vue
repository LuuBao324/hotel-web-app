<script setup lang="ts">
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useStaffSession } from '../../stores/staff-session';
import StaffIcon from '../ui/StaffIcon.vue';

const session = useStaffSession();
const router = useRouter();
const route = useRoute();
async function signOut(): Promise<void> {
    await session.logout();
    await router.replace({ name: 'staff-login' });
}
</script>

<template>
    <div class="staff-shell" :class="{ 'staff-workspace': session.authenticated }">
        <a class="skip-link" href="#main-content">Skip to content</a>
        <header class="staff-header">
            <RouterLink
                class="wordmark"
                :to="{ name: 'home' }"
                aria-label="Serein Saigon guest website"
                >serein<span class="wordmark-dot">.</span
                ><span class="wordmark-location">SAIGON</span></RouterLink
            >
            <span class="staff-area-label">FRONT DESK</span>
            <div class="staff-header-actions">
                <RouterLink :to="{ name: 'home' }" class="text-link">Hotel website</RouterLink>
                <button
                    v-if="session.authenticated"
                    class="button button-dark"
                    :disabled="session.busy"
                    @click="signOut"
                >
                    Sign out
                </button>
            </div>
        </header>
        <nav v-if="session.authenticated" class="staff-navigation" aria-label="Staff navigation">
            <RouterLink :to="{ name: 'staff-home' }"
                ><StaffIcon name="overview" /> Overview</RouterLink
            >
            <RouterLink :to="{ name: 'staff-bookings' }"
                ><StaffIcon name="reservations" /> Reservations</RouterLink
            >
            <RouterLink :to="{ name: 'staff-service-worklist' }"
                ><StaffIcon name="services" /> Service requests</RouterLink
            >
            <RouterLink :to="{ name: 'staff-room-night-report' }"
                ><StaffIcon name="report" /> Room-night report</RouterLink
            >
            <RouterLink :to="{ name: 'staff-room-timeline' }"
                ><StaffIcon name="rates" /> Room timeline</RouterLink
            >
            <RouterLink :to="{ name: 'staff-physical-rooms' }"
                ><StaffIcon name="rooms" /> Physical rooms</RouterLink
            >
            <RouterLink
                v-if="session.state.staff?.role === 'ADMIN'"
                :to="{ name: 'staff-room-types' }"
                :class="{ 'is-current-section': route.name === 'staff-calendar' }"
                :aria-current="
                    route.name === 'staff-calendar'
                        ? 'location'
                        : route.name === 'staff-room-types'
                          ? 'page'
                          : undefined
                "
                ><StaffIcon name="rates" /> Room types &amp; rates</RouterLink
            >
            <RouterLink
                v-if="session.state.staff?.role === 'ADMIN'"
                :to="{ name: 'staff-employees' }"
                ><StaffIcon name="employees" /> Employees</RouterLink
            >
            <RouterLink
                v-if="session.state.staff?.role === 'ADMIN'"
                :to="{ name: 'staff-hotel-services' }"
                ><StaffIcon name="services" /> Service catalogue</RouterLink
            >
            <RouterLink :to="{ name: 'staff-conversations' }"
                ><StaffIcon name="chat" /> Conversations</RouterLink
            >
        </nav>
        <slot />
        <footer class="staff-footer">
            <span>Serein Saigon · Staff workspace</span>
        </footer>
    </div>
</template>

<style scoped>
.staff-navigation a {
    gap: 0.45rem;
}
</style>
