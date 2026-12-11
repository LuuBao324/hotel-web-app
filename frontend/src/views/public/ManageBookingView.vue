<script setup lang="ts">
import { computed, onMounted, onScopeDispose, reactive } from 'vue';
import { RouterLink } from 'vue-router';
import { guestBookingApi } from '../../services/guest-booking-api';
import GuestBookingPayments from '../../components/bookings/GuestBookingPayments.vue';
import { bookingStatusLabel } from '../../services/booking-status';
import {
    createGuestBookingSession,
    emptyGuestBookingState,
} from '../../services/guest-booking-session';
import { onVerificationLink, takeVerificationLink } from '../../services/guest-verification-link';
import { useGuestManagementAvailability } from '../../composables/useGuestManagementAvailability';
import { roomImage } from '../../content/hotel';
import { formatDate } from '../../utils/stay';

const availability = useGuestManagementAvailability();
const state = reactive(emptyGuestBookingState());
const session = createGuestBookingSession(guestBookingApi, state);
const form = reactive({ reference: '', email: '' });
function acceptLink() {
    const link = takeVerificationLink();
    if (link.token || link.invalid) session.setLink(link.token, link.invalid);
}
acceptLink();
const unsubscribe = onVerificationLink(acceptLink);
function closeView() {
    const uncertain = state.cancellationUncertain;
    session.forget();
    form.reference = '';
    form.email = '';
    if (uncertain)
        state.message =
            'Private view closed. Request a fresh link to check whether the cancellation completed.';
}
onMounted(() => {
    void availability.load();
    window.addEventListener('pagehide', closeView);
});
onScopeDispose(() => {
    window.removeEventListener('pagehide', closeView);
    unsubscribe();
    session.dispose();
});
const enabled = computed(() => availability.status.value === 'enabled');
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
            ><span aria-current="page">Your stay</span>
        </nav>
        <header class="manage-heading">
            <p class="eyebrow">YOUR STAY, AT YOUR PACE</p>
            <h1>Your <em>booking.</em></h1>
            <p>Find the details of your stay. Make room for a change, if plans have changed.</p>
        </header>

        <section v-if="availability.status.value === 'loading'" class="manage-panel" role="status">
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
            <p class="manage-preview-note">
                Private access · verification links are single-use and expire after 15 minutes.
            </p>
            <div
                v-if="state.message && !state.requestSent"
                class="manage-message"
                role="status"
                aria-live="polite"
            >
                {{ state.message }}
            </div>

            <div v-if="!state.verified" class="manage-entry-grid">
                <aside class="manage-story">
                    <p class="eyebrow">ONLY YOUR STAY. ONLY FOR YOU.</p>
                    <h2>A private way<br />to <em>pick up your plans.</em></h2>
                    <ol class="manage-steps">
                        <li>
                            <span>01</span>
                            <div>
                                <strong>Find your reference</strong>
                                <p>Use the booking reference from your confirmation.</p>
                            </div>
                        </li>
                        <li>
                            <span>02</span>
                            <div>
                                <strong>Verify your access</strong>
                                <p>Request a one-time link for the email on your booking.</p>
                            </div>
                        </li>
                        <li>
                            <span>03</span>
                            <div>
                                <strong>Make yourself at ease</strong>
                                <p>Review your stay and the cancellation terms you accepted.</p>
                            </div>
                        </li>
                    </ol>
                </aside>
                <section v-if="state.hasLink" class="manage-panel" aria-labelledby="verify-title">
                    <p class="eyebrow">ONE SMALL STEP</p>
                    <h2 id="verify-title">Welcome back<br />to <em>your stay.</em></h2>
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
                    <p class="eyebrow">YOUR PRIVATE BOOKING</p>
                    <h2 id="lookup-title">Let’s find<br /><em>your quiet corner.</em></h2>
                    <template v-if="state.requestSent"
                        ><p role="status">
                            If your details match, verification instructions will be available in
                            the configured verification inbox for the recorded email.
                        </p>
                        <button class="text-link" @click="session.forget()">
                            Request another link
                        </button></template
                    >
                    <form v-else @submit.prevent="requestLink">
                        <div class="guest-fields">
                            <label
                                >Booking reference<input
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
                            {{ state.busy ? 'Requesting access…' : 'Request verification link' }}
                        </button>
                    </form>
                    <p class="manage-small">
                        A reference alone cannot open your booking. Private access lasts up to 15
                        minutes. Refreshing or leaving this page requires a fresh link.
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
                    <h2 id="stay-title">{{ state.booking.room.name }}</h2>
                    <img
                        class="manage-room-image"
                        :src="roomImage(state.booking.room.name).src"
                        :srcset="roomImage(state.booking.room.name).srcset"
                        sizes="(max-width: 800px) 100vw, 700px"
                        :alt="`Illustrative ${state.booking.room.name}`"
                        width="1536"
                        :height="roomImage(state.booking.room.name).height"
                    />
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
                            <dt>Your company</dt>
                            <dd>
                                {{ state.booking.guests }}
                                {{ state.booking.guests === 1 ? 'guest' : 'guests' }} ·
                                {{ nightCount }} {{ nightCount === 1 ? 'night' : 'nights' }}
                            </dd>
                        </div>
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
                    <section class="manage-rates" aria-labelledby="rates-title">
                        <h3 id="rates-title">The price you accepted</h3>
                        <dl>
                            <div v-for="night in state.booking.nightlyRates" :key="night.date">
                                <dt>{{ formatDate(night.date) }}</dt>
                                <dd>{{ money(night.priceVnd) }} VND</dd>
                            </div>
                            <div class="manage-total">
                                <dt>Total · pay at hotel</dt>
                                <dd>{{ money(state.booking.totalVnd) }} VND</dd>
                            </div>
                        </dl>
                        <p class="manage-small">
                            These are your accepted nightly prices. Later rate changes do not change
                            this agreement.
                        </p>
                    </section>
                    <GuestBookingPayments
                        :key="state.booking.id"
                        :read="session.paymentSummary"
                        :start="session.startPayment"
                        :disabled="state.busy"
                    />
                </section>
                <aside class="manage-panel manage-actions" aria-labelledby="changes-title">
                    <p class="eyebrow">A LITTLE FLEXIBILITY</p>
                    <h2 id="changes-title">Plans can<br /><em>find a new pace.</em></h2>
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
                                All {{ nightCount }} nights will be released. Your booking history
                                will be kept.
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
