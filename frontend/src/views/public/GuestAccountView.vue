<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from 'vue';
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
import { formatDate, formatVnd, hotelToday } from '../../utils/stay';
import { groupGuestReservations } from '../../utils/guest-reservations';
const route = useRoute(),
    router = useRouter();
const session = ref<Awaited<ReturnType<typeof guestSession>>>();
const rows = ref<Awaited<ReturnType<typeof reservations>>>([]);
const sections = computed(() => {
    const { current, past } = groupGuestReservations(rows.value, hotelToday());
    return [
        { id: 'current-stays', title: 'Current stays', rows: current },
        { id: 'past-stays', title: 'Past and cancelled stays', rows: past },
    ];
});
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
        :online-enabled="session.onlineEnabled"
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
                <p>Sign in with Google to see reservations linked to your email.</p>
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
                <div class="account-toolbar">
                    <p>{{ session.guest.email }}</p>
                    <button class="text-link" :disabled="working" @click="signOut">Sign out</button>
                </div>
                <template v-if="!working && !error">
                    <section
                        v-for="section in sections"
                        :key="section.id"
                        class="account-stays"
                        :aria-labelledby="section.id"
                    >
                        <h2 :id="section.id">{{ section.title }}</h2>
                        <p v-if="!section.rows.length">
                            {{
                                section.id === 'current-stays'
                                    ? 'No current reservations.'
                                    : 'No past or cancelled reservations.'
                            }}
                            <RouterLink
                                v-if="section.id === 'current-stays'"
                                class="text-link"
                                to="/#plan-stay"
                                >Find a room</RouterLink
                            >
                        </p>
                        <article v-for="row in section.rows" :key="row.id" class="account-stay">
                            <div>
                                <p class="stay-status" :data-status="row.status">
                                    {{ bookingStatusLabel(row.status) }}
                                </p>
                                <h3>{{ row.roomNameSnapshot }}</h3>
                                <p>
                                    {{ formatDate(row.checkIn, true) }} –
                                    {{ formatDate(row.checkOut, true) }}
                                </p>
                            </div>
                            <div class="stay-payment">
                                <strong>{{ formatVnd(BigInt(row.totalVnd)) }} VND</strong>
                                <span>{{
                                    row.paymentChoice === 'HOTEL'
                                        ? 'Pay at the hotel'
                                        : 'VNPAY Sandbox'
                                }}</span>
                            </div>
                            <RouterLink
                                class="button button-outline"
                                :aria-label="`View reservation for ${row.roomNameSnapshot}, ${formatDate(row.checkIn)}`"
                                :to="{ name: 'owned-reservation', params: { id: row.id } }"
                                >View reservation</RouterLink
                            >
                        </article>
                    </section>
                </template>
            </template>
        </section>
    </main>
</template>
<style scoped>
.account-stay {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 1rem 1.5rem;
    padding-block: 1rem;
    border-top: 1px solid var(--line);
}
.account-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
}
.account-toolbar p {
    overflow-wrap: anywhere;
}
.account-stays {
    margin-top: 2rem;
}
.account-stays h2 {
    margin-bottom: 0.75rem;
}
.account-stay h3 {
    margin-block: 0.3rem;
    font-size: 1.35rem;
}
.stay-payment {
    display: grid;
    gap: 0.15rem;
}
.stay-payment span,
.account-stay div > p:last-child {
    color: var(--muted);
    font-size: 0.875rem;
}
.stay-status {
    display: inline-block;
    padding: 0.15rem 0.55rem;
    border-radius: 1rem;
    background: #efeee8;
    font-size: 0.8rem;
}
.stay-status[data-status='CONFIRMED'],
.stay-status[data-status='CHECKED_IN'] {
    background: #e3ecdf;
}
.stay-status[data-status='PENDING_PAYMENT'] {
    background: #faedd0;
}
@media (max-width: 700px) {
    .account-stay {
        grid-template-columns: minmax(0, 1fr);
        justify-items: start;
    }
}
</style>
