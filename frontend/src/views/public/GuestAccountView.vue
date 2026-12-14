<script setup lang="ts">
import { defineAsyncComponent, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import BookingView from './BookingView.vue';
const ManageBookingView = defineAsyncComponent(() => import('./ManageBookingView.vue'));
import {
    guestSession,
    googleSignIn,
    guestLogout,
    reservations,
    takeReturnPath,
} from '../../services/guest-account';
import { bookingStatusLabel } from '../../services/booking-status';
import { formatDate, formatVnd } from '../../utils/stay';
const route = useRoute(),
    router = useRouter();
const session = ref<Awaited<ReturnType<typeof guestSession>>>();
const rows = ref<Awaited<ReturnType<typeof reservations>>>([]);
const error = ref(''),
    working = ref(false);
async function load() {
    working.value = true;
    error.value = '';
    try {
        session.value = await guestSession();
        if (route.query.signin === 'complete' && session.value.guest) {
            await router.replace(takeReturnPath());
        }
        if (route.name === 'my-reservations' && session.value.guest)
            rows.value = await reservations();
    } catch (e) {
        error.value = e instanceof Error ? e.message : 'Unable to load your account.';
    } finally {
        working.value = false;
    }
}
async function signIn() {
    working.value = true;
    error.value = '';
    try {
        await googleSignIn(route.query.signin ? takeReturnPath() : route.fullPath);
    } catch (e) {
        error.value = e instanceof Error ? e.message : 'Sign-in failed.';
        working.value = false;
    }
}
async function signOut() {
    working.value = true;
    try {
        await guestLogout();
        rows.value = [];
        await load();
    } catch {
        error.value = 'Sign-out could not be confirmed. Try again.';
        working.value = false;
    }
}
onMounted(load);
</script>
<template>
    <BookingView
        v-if="session && route.name === 'booking'"
        :key="session.guest?.id ?? 'anonymous'"
        :profile="session.guest"
        :online-enabled="session.onlineEnabled && !!session.guest"
    />
    <ManageBookingView
        v-else-if="session?.guest && route.name === 'owned-reservation'"
        :key="String(route.params.id)"
        :owned-id="String(route.params.id)"
    />
    <main v-else id="main-content" class="manage-page page-width">
        <header class="manage-heading">
            <h1>{{ route.name === 'booking' ? 'Reserve your stay' : 'My reservations' }}</h1>
        </header>
        <section class="manage-panel">
            <p v-if="error" role="alert">
                {{ error }} <button class="text-link" @click="load">Retry</button>
            </p>
            <p v-if="working" role="status">Please wait…</p>
            <template v-if="session && !session.guest">
                <h2>Sign in to continue</h2>
                <p>
                    Use your Google account to book and manage your stays. Your selected room and
                    dates will be checked again after sign-in.
                </p>
                <p v-if="route.query.signin === 'failed'" role="alert">
                    Sign-in did not finish. Try again with a Gmail or Google Workspace account.
                </p>
                <button
                    v-if="session.googleEnabled"
                    class="button button-dark"
                    :disabled="working"
                    @click="signIn"
                >
                    Continue with Google
                </button>
                <p v-else role="status">Google sign-in has not been configured for this hotel.</p>
                <RouterLink class="text-link" to="/booking-access"
                    >Find bookings by email</RouterLink
                >
            </template>
            <template v-else-if="session?.guest">
                <p>
                    {{ session.guest.email }} ·
                    <button class="text-link" :disabled="working" @click="signOut">Sign out</button>
                </p>
                <p v-if="!rows.length && !working && !error">
                    You have no reservations yet.
                    <RouterLink class="text-link" to="/#plan-stay">Find a room</RouterLink>
                </p>
                <article v-for="row in rows" :key="row.id" class="account-stay">
                    <div>
                        <p class="eyebrow">{{ bookingStatusLabel(row.status) }}</p>
                        <h2>{{ row.roomNameSnapshot }}</h2>
                        <p>
                            {{ formatDate(row.checkIn) }} – {{ formatDate(row.checkOut) }} ·
                            {{ row.checkIn.slice(0, 4) }}
                        </p>
                        <p>
                            {{ formatVnd(Number(row.totalVnd)) }} VND ·
                            {{
                                row.paymentChoice === 'HOTEL' ? 'Pay at the hotel' : 'VNPAY sandbox'
                            }}
                        </p>
                    </div>
                    <RouterLink
                        class="button button-outline"
                        :to="{ name: 'owned-reservation', params: { id: row.id } }"
                        >View reservation</RouterLink
                    >
                </article>
            </template>
        </section>
    </main>
</template>
<style scoped>
.account-stay {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 1rem;
    padding-block: 1.5rem;
    border-top: 1px solid var(--line);
}
</style>
