<script setup lang="ts">
import { RouterLink, useRouter } from 'vue-router';
import { useStaffSession } from '../../stores/staff-session';

const session = useStaffSession();
const router = useRouter();
async function signOut(): Promise<void> {
    await session.logout();
    await router.replace({ name: 'staff-login' });
}
</script>

<template>
    <div class="staff-shell">
        <a class="skip-link" href="#main-content">Skip to content</a>
        <header class="staff-header">
            <RouterLink
                class="wordmark"
                :to="{ name: 'home' }"
                aria-label="Serein Saigon guest website"
                >serein<span class="wordmark-dot">.</span
                ><span class="wordmark-location">SAIGON</span></RouterLink
            >
            <span class="staff-area-label">STAFF AREA</span>
            <nav aria-label="Staff navigation">
                <RouterLink
                    v-if="session.authenticated"
                    :to="{ name: 'staff-physical-rooms' }"
                    class="text-link"
                    >Physical rooms</RouterLink
                >
                <RouterLink
                    v-if="session.authenticated"
                    :to="{ name: 'staff-conversations' }"
                    class="text-link"
                    >Conversations</RouterLink
                >
                <RouterLink
                    v-if="session.authenticated"
                    :to="{ name: 'staff-home' }"
                    class="text-link"
                    >Overview</RouterLink
                >
                <RouterLink :to="{ name: 'home' }" class="text-link">Hotel website</RouterLink>
                <button
                    v-if="session.authenticated"
                    class="button button-dark"
                    :disabled="session.busy"
                    @click="signOut"
                >
                    Sign out
                </button>
            </nav>
        </header>
        <slot />
        <footer class="staff-footer">
            <span>Serein Saigon · Staff workspace</span
            ><span>A fictional hotel portfolio project.</span>
        </footer>
    </div>
</template>
