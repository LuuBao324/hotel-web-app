<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onScopeDispose, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import BookingView from './BookingView.vue';
const ManageBookingView = defineAsyncComponent(() => import('./ManageBookingView.vue'));
import {
    guestSession,
    googleSignIn,
    guestLogout,
    reservations,
    resumeGuestCheckout,
    takeReturnPath,
    type Reservation,
} from '../../services/guest-account';
import { bookingStatusLabel } from '../../services/booking-status';
import {
    formatDate,
    formatVnd,
    hotelToday,
    stayFromQuery,
    staySearchParams,
} from '../../utils/stay';
import { groupGuestReservations } from '../../utils/guest-reservations';
import { guestReturnPath } from '../../utils/guest-return-path';
import { courtyardImage } from '../../content/hotel';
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
const paying = ref<string>();
const paymentError = ref<{ id: string; message: string }>();
const checkoutLabels = {
    READY: 'Awaiting payment',
    EXPIRED: 'Payment expired',
    FAILED: 'Payment unsuccessful',
    REVIEW: 'Hotel review required',
    UNAVAILABLE: 'Payment unavailable',
};
const hotelClock = new Intl.DateTimeFormat('en-GB', {
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
});
let alive = true;
onScopeDispose(() => {
    alive = false;
});
watch(rows, (list, _previous, onCleanup) => {
    const next = Math.min(
        ...list.flatMap(({ checkout }) =>
            checkout?.state === 'READY' ? [checkout.expiresInMs] : [],
        ),
    );
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(async () => {
        const updated = await reservations().catch(() => null);
        if (alive && updated && rows.value === list) rows.value = updated;
    }, next + 250);
    onCleanup(() => window.clearTimeout(timer));
});

function searchForStay(row: Reservation) {
    const query = staySearchParams(row, row.roomCount);
    return { name: 'stay-search', query: stayFromQuery(query) ? query : {} };
}
async function continuePayment(row: Reservation) {
    if (paying.value) return;
    paying.value = row.id;
    paymentError.value = undefined;
    try {
        const next = await resumeGuestCheckout(row.id);
        if (!alive) return;
        if (next.state === 'READY' && 'paymentUrl' in next) {
            window.location.assign(next.paymentUrl);
            return;
        }
        if (next.state === 'RESERVATION') {
            await router.push({ name: 'owned-reservation', params: { id: row.id } });
            return;
        }
        rows.value = await reservations();
    } catch (failure) {
        paymentError.value = {
            id: row.id,
            message: failure instanceof Error ? failure.message : 'Could not reopen this payment.',
        };
    } finally {
        paying.value = undefined;
    }
}
async function load() {
    working.value = true;
    error.value = '';
    try {
        session.value = await guestSession();
        if (route.query.signin === 'complete' && session.value.guest) {
            await router.replace(takeReturnPath());
            if (route.name !== 'my-reservations') return;
        }
        if (route.name === 'guest-sign-in' && session.value.guest) {
            await router.replace(guestReturnPath(route.query.next));
            return;
        }
        if (
            !session.value.guest &&
            (route.name === 'my-reservations' || route.name === 'owned-reservation')
        ) {
            const failed = route.query.signin === 'failed';
            await router.replace({
                name: 'guest-sign-in',
                query: {
                    next: failed ? takeReturnPath() : guestReturnPath(route.path),
                    ...(failed ? { signin: 'failed' } : {}),
                },
            });
            return;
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
        await googleSignIn(guestReturnPath(route.query.next));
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
        v-if="session && (route.name === 'booking' || route.name === 'room-cart')"
        :key="session.guest?.id ?? 'anonymous'"
        :profile="session.guest"
        :online-enabled="session.onlineEnabled"
        :google-enabled="session.googleEnabled"
    />
    <ManageBookingView
        v-else-if="session?.guest && route.name === 'owned-reservation'"
        :key="String(route.params.id)"
        :owned-id="String(route.params.id)"
    />
    <main
        v-else-if="route.name === 'guest-sign-in'"
        id="main-content"
        class="guest-sign-in page-width"
    >
        <div class="sign-in-panel" :aria-busy="working">
            <h1>Sign in</h1>
            <p>Use the email from your booking to see your reservations.</p>
            <p v-if="error" class="sign-in-alert" role="alert">{{ error }}</p>
            <p v-else-if="route.query.signin === 'failed'" class="sign-in-alert" role="alert">
                Sign-in did not finish. Try again with a Gmail or Google Workspace account.
            </p>
            <p v-if="working" role="status">
                {{ session ? 'Opening Google…' : 'Checking your session…' }}
            </p>
            <button
                v-if="session?.googleEnabled"
                class="button button-dark sign-in-action"
                type="button"
                :disabled="working"
                @click="signIn"
            >
                <span class="google-mark" aria-hidden="true">G</span>
                Continue with Google
            </button>
            <button
                v-else-if="error && !session"
                class="button button-outline sign-in-action"
                type="button"
                :disabled="working"
                @click="load"
            >
                Try again
            </button>
            <p v-else-if="session" class="sign-in-unavailable">
                Google sign-in is currently unavailable.
            </p>
            <div class="sign-in-fallback">
                <h2>Find an existing booking</h2>
                <p>Get a one-time code by email to view your reservations.</p>
                <RouterLink
                    class="button button-outline sign-in-action"
                    :to="{ name: 'booking-email' }"
                    >Find a booking by email</RouterLink
                >
                <RouterLink
                    v-if="
                        guestReturnPath(route.query.next).startsWith('/reserve/') ||
                        guestReturnPath(route.query.next).split('?')[0] === '/cart'
                    "
                    class="button button-outline sign-in-action"
                    :to="guestReturnPath(route.query.next)"
                    >Continue as guest</RouterLink
                >
            </div>
        </div>
        <img
            class="sign-in-image"
            :src="courtyardImage.src"
            :srcset="courtyardImage.srcset"
            sizes="(max-width: 700px) 1px, 55vw"
            width="1536"
            :height="courtyardImage.height"
            alt=""
            decoding="async"
        />
    </main>
    <main v-else id="main-content" class="manage-page page-width">
        <header class="manage-heading">
            <h1>
                {{
                    route.name === 'room-cart'
                        ? 'Your room cart'
                        : route.name === 'booking'
                          ? 'Reserve your stay'
                          : 'My reservations'
                }}
            </h1>
        </header>
        <section class="manage-panel">
            <p v-if="error" role="alert">
                {{ error }} <button class="button button-outline" @click="load">Try again</button>
            </p>
            <p v-if="working" role="status">Please wait…</p>
            <template v-if="session?.guest">
                <div class="account-toolbar">
                    <p>{{ session.guest.email }}</p>
                    <div class="account-toolbar-actions">
                        <RouterLink class="button button-outline" :to="{ name: 'guest-profile' }"
                            >Edit profile</RouterLink
                        >
                        <button class="button button-outline" :disabled="working" @click="signOut">
                            Sign out
                        </button>
                    </div>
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
                        </p>
                        <RouterLink
                            v-if="section.id === 'current-stays' && !section.rows.length"
                            class="button button-dark find-room-action"
                            :to="{ name: 'stay-search' }"
                            >Find a room</RouterLink
                        >
                        <article v-for="row in section.rows" :key="row.id" class="account-stay">
                            <div>
                                <p class="stay-status" :data-status="row.status">
                                    {{
                                        row.checkout
                                            ? checkoutLabels[row.checkout.state]
                                            : bookingStatusLabel(row.status)
                                    }}
                                </p>
                                <p v-if="row.checkout?.state === 'REVIEW'">
                                    The hotel needs to review this payment.
                                </p>
                                <p v-if="row.checkout?.state === 'READY'">
                                    Rooms held until
                                    {{ hotelClock.format(new Date(row.checkout.expiresAt)) }} hotel
                                    time.
                                </p>
                                <p v-if="paymentError?.id === row.id" role="alert">
                                    {{ paymentError.message }}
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
                                v-if="
                                    row.checkout?.state === 'EXPIRED' ||
                                    row.checkout?.state === 'FAILED'
                                "
                                class="button button-outline"
                                :to="searchForStay(row)"
                                >Find rooms again</RouterLink
                            >
                            <button
                                v-else-if="row.checkout?.state === 'READY'"
                                type="button"
                                class="button button-dark"
                                :disabled="Boolean(paying)"
                                @click="continuePayment(row)"
                            >
                                {{ paying === row.id ? 'Checking payment…' : 'Continue payment' }}
                            </button>
                            <RouterLink
                                v-else-if="row.status !== 'PENDING_PAYMENT'"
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
.guest-sign-in {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
    margin-block: clamp(1.5rem, 6vw, 5rem);
    border: 1px solid var(--line);
    border-radius: 1rem;
    background: var(--paper);
    overflow: hidden;
}
.sign-in-panel {
    align-self: center;
    min-width: 0;
    padding: clamp(1.25rem, 5vw, 4.5rem);
}
.sign-in-panel h1 {
    font-size: clamp(2.65rem, 6vw, 4.5rem);
    line-height: 1.08;
    margin-bottom: 0.75rem;
}
.sign-in-panel h2 {
    font-size: 1.5rem;
}
.sign-in-fallback {
    margin-top: 1.5rem;
    padding-top: 1.25rem;
    border-top: 1px solid var(--line);
}
.sign-in-panel p {
    margin-block: 0.6rem;
    color: var(--muted);
}
.sign-in-action {
    width: 100%;
    margin-top: 0.65rem;
}
.google-mark {
    display: grid;
    width: 1.5rem;
    height: 1.5rem;
    place-items: center;
    border-radius: 50%;
    background: white;
    color: #345886;
    font-weight: 700;
}
.sign-in-image {
    width: 100%;
    height: 100%;
    min-height: 28rem;
    object-fit: cover;
}
.sign-in-panel .sign-in-alert {
    padding: 0.65rem;
    border-radius: 0.4rem;
    background: #faedd0;
    color: var(--ink);
}
.find-room-action {
    margin-top: 0.65rem;
}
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
.account-toolbar-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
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
    .guest-sign-in {
        grid-template-columns: minmax(0, 1fr);
    }
    .sign-in-image {
        display: none;
    }
    .account-stay {
        grid-template-columns: minmax(0, 1fr);
        justify-items: start;
    }
}
</style>
