<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { guestBookingApi, type GuestAccess } from '../../services/guest-booking-api';
import GuestBookingPayments from '../../components/bookings/GuestBookingPayments.vue';
import { bookingStatusLabel } from '../../services/booking-status';
import { serviceStatusLabel } from '../../services/booking-services';
import {
    createGuestBookingSession,
    emptyGuestBookingState,
} from '../../services/guest-booking-session';
import { onVerificationLink, takeVerificationLink } from '../../services/guest-verification-link';
import { useGuestManagementAvailability } from '../../composables/useGuestManagementAvailability';
import { formatDate } from '../../utils/stay';
import { takeBookingLookupEmail } from '../../services/booking-lookup-prefill';

import { ownedAccess } from '../../services/guest-account';
const props = defineProps<{ ownedId?: string; recoveredAccess?: GuestAccess }>();
const emit = defineEmits<{ closeRecovered: [] }>();
const router = useRouter();
const accountError = reactive({ message: '', loading: !!props.ownedId });
async function openAccountStay() {
    if (!props.ownedId) return;
    accountError.loading = true;
    accountError.message = '';
    try {
        await session.openOwned(await ownedAccess(props.ownedId));
    } catch (e) {
        accountError.message = e instanceof Error ? e.message : 'Could not open your reservation.';
    } finally {
        accountError.loading = false;
    }
    if (state.booking && router.currentRoute.value.hash === '#payment') {
        await nextTick();
        document.getElementById('payment')?.focus();
    }
}
const availability = useGuestManagementAvailability();
const state = reactive(emptyGuestBookingState());
const session = createGuestBookingSession(guestBookingApi, state);
const copyFeedback = ref('');
watch(
    () => state.booking?.id,
    () => {
        copyFeedback.value = '';
    },
);
async function copyReference() {
    const booking = state.booking;
    if (!booking) return;
    let feedback = 'Booking reference copied.';
    try {
        await navigator.clipboard.writeText(booking.reference);
    } catch {
        feedback = 'Could not copy. Select the booking reference to copy it manually.';
    }
    if (state.booking?.id === booking.id) copyFeedback.value = feedback;
}
const carriedReference: unknown = window.history.state?.bookingReference;
const form = reactive({
    reference:
        typeof carriedReference === 'string' && /^H-[0-9A-F]{24}$/.test(carriedReference)
            ? carriedReference
            : '',
    email: takeBookingLookupEmail(carriedReference),
});
function acceptLink() {
    const link = takeVerificationLink();
    if (link.token || link.invalid) session.setLink(link.token, link.invalid);
}
acceptLink();
const unsubscribe = onVerificationLink(acceptLink);
function closeView() {
    if (props.recoveredAccess) {
        session.forget();
        emit('closeRecovered');
        return;
    }
    if (props.ownedId) {
        session.forget();
        void router.push({ name: 'my-reservations' });
        return;
    }
    const uncertain = state.cancellationUncertain;
    session.forget();
    form.reference = '';
    form.email = '';
    if (uncertain)
        state.message =
            'Private view closed. Request a fresh link to check whether the cancellation completed.';
}
onMounted(() => {
    if (props.recoveredAccess) {
        void session.openOwned(props.recoveredAccess);
        return;
    }
    if (props.ownedId) {
        void openAccountStay();
        return;
    }
    void availability.load();
    window.addEventListener('pagehide', closeView);
});
onScopeDispose(() => {
    window.removeEventListener('pagehide', closeView);
    unsubscribe();
    session.dispose();
});
const enabled = computed(
    () => !!props.ownedId || !!props.recoveredAccess || availability.status.value === 'enabled',
);
const money = (value: string) => new Intl.NumberFormat('en-GB').format(BigInt(value));
const moment = (value: string) =>
    new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(new Date(value));
const nightCount = computed(() => state.booking?.nightlyRates.length ?? 0);
async function requestLink() {
    await session.request(form.reference, form.email);
    if (state.requestSent) form.email = '';
}
</script>

<template>
    <main
        id="main-content"
        class="manage-page page-width"
        :aria-busy="state.busy || availability.status.value === 'loading'"
    >
        <nav class="breadcrumbs" aria-label="Breadcrumb">
            <RouterLink :to="{ name: 'home' }">Home</RouterLink><span aria-hidden="true">/</span
            ><RouterLink v-if="ownedId" to="/my-reservations">My reservations</RouterLink
            ><span aria-current="page">Your stay</span>
        </nav>
        <header class="manage-heading">
            <h1>Your reservation</h1>
        </header>

        <section v-if="ownedId && (accountError.loading || !state.verified)" class="manage-panel">
            <p role="status">
                {{ accountError.message || state.message || 'Opening your reservation…' }}
            </p>
            <button v-if="!accountError.loading" class="text-link" @click="openAccountStay">
                Retry
            </button>
            <RouterLink class="text-link" to="/my-reservations">My reservations</RouterLink>
        </section>
        <section v-else-if="recoveredAccess && !state.verified" class="manage-panel">
            <p role="status">{{ state.message || 'Opening your reservation…' }}</p>
            <button class="text-link" @click="closeView">Return to reservations</button>
        </section>
        <section
            v-else-if="!ownedId && availability.status.value === 'loading'"
            class="manage-panel"
            role="status"
        >
            <span class="loading-spinner" aria-hidden="true"></span> Preparing your private booking
            access…
        </section>
        <section v-else-if="!enabled" class="manage-panel manage-unavailable">
            <p class="eyebrow">A MOMENT FOR YOUR STAY</p>
            <h2>
                {{
                    availability.status.value === 'error'
                        ? 'A small pause.'
                        : 'Your confirmation is still yours.'
                }}
            </h2>
            <p>
                {{
                    availability.status.value === 'error'
                        ? 'We could not check online booking access. Please try again.'
                        : 'Online booking changes are not available on this demo yet. Keep your confirmation and booking reference for your records.'
                }}
            </p>
            <button
                v-if="availability.status.value === 'error'"
                class="button button-dark"
                @click="availability.load(true)"
            >
                Try again
            </button>
            <RouterLink v-else class="text-link" :to="{ name: 'home' }"
                >Return to the hotel</RouterLink
            >
        </section>
        <template v-else>
            <div
                v-if="state.message && !state.requestSent"
                class="manage-message"
                role="status"
                aria-live="polite"
            >
                {{ state.message }}
            </div>

            <div v-if="!state.verified" class="manage-entry-grid">
                <section v-if="state.hasLink" class="manage-panel" aria-labelledby="verify-title">
                    <h2 id="verify-title">Open your booking</h2>
                    <p>
                        Your one-time link is ready. Choose “Verify access” to open the booking
                        privately.
                    </p>
                    <button
                        class="button button-dark"
                        :disabled="state.busy"
                        @click="session.verify()"
                    >
                        {{ state.busy ? 'Verifying…' : 'Verify access' }}
                    </button>
                    <button
                        class="text-link manage-secondary"
                        :disabled="state.busy"
                        @click="closeView"
                    >
                        Use another booking
                    </button>
                    <p class="manage-small">
                        Links expire after 15 minutes and can be used once. Opening this page alone
                        does not use your link.
                    </p>
                </section>
                <section v-else class="manage-panel" aria-labelledby="lookup-title">
                    <h2 id="lookup-title">
                        {{ state.requestSent ? 'Check your email' : 'Find your booking' }}
                    </h2>
                    <template v-if="state.requestSent"
                        ><p role="status">
                            If the details match a booking, we will send a private access link to
                            the email on that booking.
                        </p>
                        <button class="text-link" @click="session.forget()">
                            Request another link
                        </button></template
                    >
                    <form v-else @submit.prevent="requestLink">
                        <div class="guest-fields">
                            <label
                                >Booking reference (from your confirmation)<input
                                    v-model="form.reference"
                                    name="booking-reference"
                                    autocomplete="off"
                                    maxlength="26"
                                    pattern="[Hh]-[0-9a-fA-F]{24}"
                                    placeholder="H-…"
                                    required
                                    :disabled="state.busy" /></label
                            ><label
                                >Email on the booking<input
                                    v-model="form.email"
                                    type="email"
                                    name="booking-email"
                                    autocomplete="email"
                                    maxlength="254"
                                    required
                                    :disabled="state.busy"
                            /></label>
                        </div>
                        <button class="button button-dark" :disabled="state.busy">
                            {{ state.busy ? 'Requesting access…' : 'Send access link' }}
                        </button>
                    </form>
                    <p class="manage-small">
                        The link can be used once and expires after 15 minutes.
                    </p>
                </section>
            </div>

            <section v-else-if="!state.booking" class="manage-panel">
                <h2>Your access is verified.</h2>
                <p v-if="state.busy" role="status">Loading your private stay details…</p>
                <p v-else>
                    We could not finish loading the stay. Retry this safe read before making
                    changes.
                </p>
                <button class="button button-dark" :disabled="state.busy" @click="session.reload()">
                    {{ state.busy ? 'Loading…' : 'Load booking' }}</button><button
                    class="text-link manage-secondary"
                    @click="closeView"
                >
                    Close private view
                </button>
            </section>
            <div v-else class="manage-booking-grid">
                <section class="manage-agreement" aria-labelledby="stay-title">
                    <div class="manage-reference-row">
                        <span class="eyebrow">{{ state.booking.reference }}</span><span
                            class="manage-status"
                            :class="{ 'is-cancelled': state.booking.status === 'CANCELLED' }"
                            >{{ bookingStatusLabel(state.booking.status) }}</span
                        >
                    </div>
                    <button type="button" class="text-link min-h-11" @click="copyReference">
                        Copy booking reference
                    </button>
                    <span v-if="copyFeedback" class="manage-small" role="status">
                        {{ copyFeedback }}
                    </span>
                    <h2 id="stay-title">{{ state.booking.room.name }}</h2>
                    <dl class="manage-facts">
                        <div>
                            <dt>Arrival</dt>
                            <dd>
                                {{ formatDate(state.booking.checkIn) }}
                                {{ state.booking.checkIn.slice(0, 4) }}
                            </dd>
                        </div>
                        <div>
                            <dt>Departure</dt>
                            <dd>
                                {{ formatDate(state.booking.checkOut) }}
                                {{ state.booking.checkOut.slice(0, 4) }}
                            </dd>
                        </div>
                        <div>
                            <dt>Guests and nights</dt>
                            <dd>
                                {{ state.booking.guests }}
                                {{ state.booking.guests === 1 ? 'guest' : 'guests' }} ·
                                {{ nightCount }} {{ nightCount === 1 ? 'night' : 'nights' }}
                            </dd>
                        </div>
                    </dl>
                </section>
                <GuestBookingPayments
                    id="payment"
                    tabindex="-1"
                    :key="state.booking.id"
                    :read="session.paymentSummary"
                    :cancelled="state.booking.status === 'CANCELLED'"
                    :disabled="state.busy"
                />
                <section class="manage-booking-details" aria-label="Booking details">
                    <details class="manage-detail">
                        <summary>Price breakdown</summary>
                        <section class="manage-rates" aria-label="Accepted nightly prices">
                            <dl>
                                <div v-for="night in state.booking.nightlyRates" :key="night.date">
                                    <dt>{{ formatDate(night.date) }}</dt>
                                    <dd>{{ money(night.priceVnd) }} VND</dd>
                                </div>
                                <div class="manage-total">
                                    <dt>Booking total</dt>
                                    <dd>{{ money(state.booking.totalVnd) }} VND</dd>
                                </div>
                            </dl>
                            <p class="manage-small">
                                These are your accepted nightly prices. Later rate changes do not
                                change this agreement.
                            </p>
                        </section>
                    </details>
                    <details v-if="state.booking.services?.length" class="manage-detail" open>
                        <summary>Hotel services</summary>
                        <ul class="manage-rates list-none p-0">
                            <li
                                v-for="service in state.booking.services"
                                :key="service.id"
                                class="py-2"
                            >
                                <strong>{{ service.name }}</strong>
                                <p>
                                    {{ formatDate(service.date) }}
                                    {{ service.date.slice(0, 4) }} &#183; Quantity
                                    {{ service.quantity }} &#183;
                                    {{ serviceStatusLabel[service.status] }}
                                </p>
                                <p v-if="service.chargeStatus === 'REVERSED'">Charge reversed</p>
                                <p v-else-if="service.chargeStatus === 'POSTED'">
                                    {{ money(service.amountVnd) }} VND added to payment balance
                                </p>
                                <p v-else-if="service.status !== 'CANCELLED'">
                                    {{
                                        service.amountVnd === '0'
                                            ? 'Complimentary'
                                            : 'Estimated charge: ' +
                                              money(service.amountVnd) +
                                              ' VND'
                                    }}
                                </p>
                            </li>
                        </ul>
                    </details>
                    <details class="manage-detail">
                        <summary>Guest details</summary>
                        <dl class="manage-facts">
                            <div>
                                <dt>Guest</dt>
                                <dd>{{ state.booking.guest.name }}</dd>
                            </div>
                            <div>
                                <dt>Email</dt>
                                <dd>{{ state.booking.guest.email }}</dd>
                            </div>
                            <div>
                                <dt>Phone</dt>
                                <dd>{{ state.booking.guest.phone }}</dd>
                            </div>
                        </dl>
                    </details>
                </section>
                <aside class="manage-panel manage-actions" aria-labelledby="changes-title">
                    <h2 id="changes-title">Cancellation</h2>
                    <template v-if="state.booking.status === 'CANCELLED'"
                        ><p class="manage-cancelled-title">Your stay has been cancelled.</p>
                        <p v-if="state.booking.cancelledAt">
                            Recorded {{ moment(state.booking.cancelledAt) }} (Ho Chi Minh City).
                        </p>
                        <p>
                            Your original agreement remains available here. Recorded payments are
                            separate from cancellation; contact the hotel about settlement.
                        </p></template
                    >
                    <p v-else-if="state.booking.status !== 'CONFIRMED'">
                        Your booking is
                        {{ bookingStatusLabel(state.booking.status).toLowerCase() }}. Online
                        cancellation is unavailable for this state. Contact the hotel for
                        assistance.
                    </p>
                    <template v-else>
                        <p>{{ state.booking.policy.terms }}</p>
                        <p class="manage-deadline">
                            Accepted deadline<br /><strong>{{
                                moment(state.booking.cancellationDeadlineAt)
                            }}</strong
                            ><br />Ho Chi Minh City time
                        </p>
                        <div v-if="state.cancellationUncertain" class="manage-warning">
                            <h3>
                                {{
                                    state.busy
                                        ? 'Confirming your stay…'
                                        : 'Let’s check before changing anything.'
                                }}
                            </h3>
                            <p>
                                {{
                                    state.busy
                                        ? 'Please wait while we confirm the booking result.'
                                        : 'Read the current booking status before another attempt.'
                                }}
                            </p>
                            <button
                                class="button button-dark"
                                :disabled="state.busy"
                                @click="session.reload()"
                            >
                                {{ state.busy ? 'Checking…' : 'Check booking status' }}
                            </button>
                        </div>
                        <div
                            v-else-if="state.confirming"
                            class="manage-warning"
                            role="group"
                            aria-labelledby="cancel-confirm-title"
                        >
                            <h3 id="cancel-confirm-title">Cancel this stay?</h3>
                            <p>
                                This cancels the entire stay. Any refund is handled separately by
                                the hotel.
                            </p>
                            <button
                                class="button button-dark"
                                :disabled="state.busy"
                                @click="session.cancel()"
                            >
                                {{
                                    state.busy ? 'Cancelling…' : 'Yes, cancel my stay'
                                }}</button><button
                                class="text-link manage-secondary"
                                :disabled="state.busy"
                                @click="session.keepBooking()"
                            >
                                Keep my stay
                            </button>
                        </div>
                        <template v-else
                            ><button
                                v-if="state.preview?.canCancel"
                                class="button manage-cancel-button"
                                :disabled="state.busy"
                                @click="session.reviewCancellation()"
                            >
                                {{ state.busy ? 'Checking the terms…' : 'Review cancellation' }}
                            </button>
                            <p
                                v-else-if="state.preview?.unavailableReason === 'DEADLINE_PASSED'"
                                class="manage-warning"
                            >
                                The accepted online cancellation deadline has passed. Your stay
                                remains confirmed.
                            </p>
                            <button
                                v-else
                                class="button button-dark"
                                :disabled="state.busy"
                                @click="session.reload()"
                            >
                                Check cancellation terms
                            </button></template
                        >
                    </template>
                    <div class="manage-access-actions">
                        <button class="text-link" :disabled="state.busy" @click="session.reload()">
                            Refresh booking</button
                        ><button class="text-link" @click="closeView">Close private view</button>
                    </div>
                    <p class="manage-small">
                        Private access lasts up to 15 minutes. Closing, leaving or refreshing this
                        view hides your booking. A fresh link is needed to open it again.
                    </p>
                </aside>
            </div>
        </template>
    </main>
</template>
