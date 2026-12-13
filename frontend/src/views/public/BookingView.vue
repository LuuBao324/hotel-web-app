<script setup lang="ts">
import { computed, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { fetchAvailability } from '../../services/availability';
import {
    BookingRequestError,
    fetchBookingPolicy,
    submitBooking,
    type BookingPolicy,
    type BookingReceipt,
} from '../../services/bookings';
import {
    clearSavedBooking,
    readSavedBooking,
    saveBooking,
    type BookingAttempt,
    type BookingSummary,
} from '../../services/booking-attempt';
import type { AvailableRoom } from '../../types/availability';
import { formatDate, formatVnd, stayFromQuery } from '../../utils/stay';
import { roomImage } from '../../content/hotel';
import type { GuestProfile } from '../../services/guest-account';
const props = defineProps<{ profile: GuestProfile | null; onlineEnabled: boolean }>();
const paymentChoice = ref<'HOTEL' | 'ONLINE_SANDBOX'>('HOTEL');

const route = useRoute();
const router = useRouter();
const guest = reactive({
    name: props.profile?.name ?? '',
    email: props.profile?.email ?? '',
    phone: props.profile?.phone ?? '',
});
const accepted = ref(false);
const loading = ref(false);
const submitting = ref(false);
const error = ref('');
const loadError = ref('');
const storageError = ref(false);
const room = ref<AvailableRoom | null>(null);
const policy = ref<BookingPolicy | null>(null);
const pending = ref<BookingAttempt | null>(null);
const receipt = ref<BookingReceipt | null>(null);
const confirmedStay = ref<BookingSummary | null>(null);
const stay = computed(() => stayFromQuery(route.query));
const roomId = computed(() => {
    const raw = route.params.id;
    if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
});
const summaryStay = computed(() => pending.value?.input ?? stay.value);
const summaryName = computed(
    () => pending.value?.roomName ?? room.value?.roomType.name ?? 'Your room',
);
const summaryTotal = computed(
    () => pending.value?.input.reviewedTotalVnd ?? String(room.value?.roomSubtotal ?? 0),
);
const summaryPolicy = computed(() => pending.value?.policy ?? policy.value);
const detailLink = computed(() => ({
    name: 'room-detail',
    params: { id: roomId.value ?? 1 },
    query: route.query,
}));
let active: AbortController | undefined;

function restoreSavedBooking(): void {
    if (submitting.value) return;
    receipt.value = null;
    confirmedStay.value = null;
    pending.value = null;
    try {
        const saved = readSavedBooking(props.profile?.id);
        if (saved?.status === 'pending') pending.value = saved.attempt;
        if (
            saved?.status === 'confirmed' &&
            saved.summary.roomTypeId === roomId.value &&
            saved.summary.checkIn === route.query.checkIn &&
            saved.summary.checkOut === route.query.checkOut &&
            String(saved.summary.guests) === route.query.guests
        ) {
            receipt.value = saved.receipt;
            confirmedStay.value = saved.summary;
        }
    } catch {
        storageError.value = true;
    }
}

function money(value: string): string {
    return new Intl.NumberFormat('en-GB').format(BigInt(value));
}

function deadline(value: string): string {
    return new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Ho_Chi_Minh',
    }).format(new Date(value));
}

async function loadReview(): Promise<void> {
    active?.abort();
    restoreSavedBooking();
    loading.value = false;
    room.value = null;
    policy.value = null;
    accepted.value = false;
    loadError.value = '';
    const query = stay.value;
    const id = roomId.value;
    if (pending.value) {
        const original = pending.value.input;
        if (
            id !== original.roomTypeId ||
            route.query.checkIn !== original.checkIn ||
            route.query.checkOut !== original.checkOut ||
            route.query.guests !== String(original.guests)
        ) {
            await router.replace({
                name: 'booking',
                params: { id: original.roomTypeId },
                query: {
                    checkIn: original.checkIn,
                    checkOut: original.checkOut,
                    guests: String(original.guests),
                },
            });
        }
        return;
    }
    if (!query || id === null || pending.value || receipt.value || storageError.value) return;
    const controller = new AbortController();
    active = controller;
    loading.value = true;
    try {
        const [availability, terms] = await Promise.all([
            fetchAvailability(query, controller.signal),
            fetchBookingPolicy(query.checkIn, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        room.value = availability.data.find((entry) => entry.roomType.id === id) ?? null;
        policy.value = terms;
    } catch {
        if (!controller.signal.aborted)
            loadError.value = 'We could not refresh your stay. Please try again.';
    } finally {
        if (active === controller) loading.value = false;
    }
}

watch(
    () => [route.params.id, route.query.checkIn, route.query.checkOut, route.query.guests],
    () => void loadReview(),
    { immediate: true },
);
onScopeDispose(() => active?.abort());

async function confirmBooking(): Promise<void> {
    if (submitting.value || receipt.value || storageError.value) return;
    error.value = '';
    if (!pending.value) {
        if (!accepted.value || !room.value || !policy.value || !stay.value || roomId.value === null)
            return;
        if (!guest.name.trim() || !guest.email.trim() || !guest.phone.trim()) {
            error.value = 'Please complete your contact details.';
            return;
        }
        const attempt: BookingAttempt = {
            key: crypto.randomUUID(),
            roomName: room.value.roomType.name,
            policy: { ...policy.value },
            input: {
                ...stay.value,
                paymentChoice: paymentChoice.value,
                roomTypeId: roomId.value,
                guest: {
                    name: guest.name.trim(),
                    email: guest.email.trim().toLowerCase(),
                    phone: guest.phone.trim(),
                },
                reviewedTotalVnd: String(room.value.roomSubtotal),
                reviewedPolicyVersion: policy.value.version,
            },
        };
        try {
            // Persist before sending: a reload must replay the exact same request and key.
            saveBooking({ status: 'pending', attempt }, props.profile?.id);
            pending.value = attempt;
        } catch {
            error.value =
                'This browser could not save your request safely. Allow session storage before booking.';
            return;
        }
    }
    submitting.value = true;
    const attempt = pending.value;
    try {
        const result = await submitBooking(attempt.input, attempt.key);
        receipt.value = result;
        confirmedStay.value = {
            roomTypeId: attempt.input.roomTypeId,
            roomName: attempt.roomName,
            checkIn: attempt.input.checkIn,
            checkOut: attempt.input.checkOut,
            guests: attempt.input.guests,
        };
        guest.name = '';
        guest.email = '';
        guest.phone = '';
        try {
            saveBooking(
                { status: 'confirmed', receipt: result, summary: confirmedStay.value },
                props.profile?.id,
            );
        } catch {
            // If storage fails, the original persisted key still makes a reload safe to replay.
        }
        pending.value = null;
        if (props.profile && attempt.input.paymentChoice === 'ONLINE_SANDBOX')
            await router.push({
                name: 'owned-reservation',
                params: { id: result.bookingId },
                hash: '#payment',
            });
    } catch (failure: unknown) {
        error.value = failure instanceof Error ? failure.message : 'Please retry this request.';
        if (failure instanceof BookingRequestError && failure.definitive) {
            try {
                clearSavedBooking(props.profile?.id);
                pending.value = null;
                accepted.value = false;
                if (failure.code !== 'VALIDATION_ERROR') await loadReview();
            } catch {
                storageError.value = true;
            }
        }
    } finally {
        submitting.value = false;
    }
}

function startAnotherStay(): void {
    try {
        clearSavedBooking(props.profile?.id);
        receipt.value = null;
        confirmedStay.value = null;
        void loadReview();
    } catch {
        storageError.value = true;
    }
}
</script>

<template>
    <main id="main-content" class="checkout-page page-width">
        <section v-if="storageError" class="empty-state" role="alert">
            <h1>Let’s keep your request safe.</h1>
            <p>
                The saved request is unavailable. Please keep this tab and any booking reference.
                Booking cannot continue safely in this browser session.
            </p>
        </section>
        <section
            v-else-if="receipt"
            class="confirmation-panel"
            aria-labelledby="confirmation-title"
        >
            <span class="confirmation-mark" aria-hidden="true">✓</span>
            <p class="eyebrow">A LITTLE TIME, JUST FOR YOU</p>
            <h1 id="confirmation-title">Your stay is <em>confirmed.</em></h1>
            <p>We look forward to welcoming you. Keep your booking reference for your records.</p>
            <dl class="confirmation-facts">
                <div v-if="confirmedStay">
                    <dt>Your stay</dt>
                    <dd>
                        {{ confirmedStay.roomName }}<br />{{ formatDate(confirmedStay.checkIn) }} —
                        {{ formatDate(confirmedStay.checkOut) }} · {{ confirmedStay.guests }} guests
                    </dd>
                </div>
                <div>
                    <dt>Booking reference</dt>
                    <dd class="booking-reference">{{ receipt.reference }}</dd>
                </div>
                <div>
                    <dt>Reservation total</dt>
                    <dd>{{ money(receipt.totalVnd) }} VND</dd>
                </div>
                <div>
                    <dt>Status</dt>
                    <dd>Confirmed</dd>
                </div>
            </dl>
            <p class="checkout-note">
                No payment has been collected. Keep this confirmation for your records.
            </p>
            <RouterLink
                v-if="profile"
                class="text-link manage-secondary"
                :to="{ name: 'owned-reservation', params: { id: receipt.bookingId } }"
                >Manage this reservation</RouterLink
            >
            <RouterLink v-else class="text-link manage-secondary" to="/booking-access"
                >Find or manage this reservation by email</RouterLink
            >
            <button class="button button-dark" @click="startAnotherStay">Plan another stay</button>
        </section>
        <template v-else>
            <nav class="breadcrumbs" aria-label="Breadcrumb">
                <RouterLink :to="{ name: 'home', query: route.query, hash: '#rooms' }"
                    >Rooms</RouterLink
                >
                <span aria-hidden="true">/</span>
                <template v-if="roomId && !pending">
                    <RouterLink :to="detailLink">Room details</RouterLink>
                    <span aria-hidden="true">/</span>
                </template>
                <span aria-current="page">Review and reserve</span>
            </nav>
            <header class="checkout-heading">
                <h1>Review your <em>stay.</em></h1>
                <p>Review the dates, payment choice and cancellation terms.</p>
            </header>
            <div v-if="!pending && (!stay || roomId === null)" class="empty-state">
                <h2>Let’s choose your stay first.</h2>
                <p>Select a room and valid dates before making a reservation.</p>
                <RouterLink class="button button-dark" :to="{ name: 'home', hash: '#plan-stay' }"
                    >Find your stay</RouterLink
                >
            </div>
            <div v-else-if="loading" class="detail-loading" role="status">
                <span class="loading-spinner"></span>
                <p>Refreshing your room and booking terms…</p>
            </div>
            <div v-else-if="loadError" class="empty-state" role="alert">
                <h2>A small pause.</h2>
                <p>{{ loadError }}</p>
                <button class="button button-dark" @click="loadReview">Try again</button>
            </div>
            <div v-else-if="!pending && !room" class="empty-state">
                <h2>This corner is already taken.</h2>
                <p>
                    The room is unavailable for this stay. Choose another room or change your dates.
                </p>
                <RouterLink
                    class="button button-dark"
                    :to="{ name: 'home', query: route.query, hash: '#rooms' }"
                    >Explore available rooms</RouterLink
                >
            </div>
            <div v-else class="checkout-layout">
                <aside v-if="summaryStay" class="checkout-summary" aria-label="Your stay summary">
                    <img
                        :src="roomImage(summaryName).src"
                        :srcset="roomImage(summaryName).srcset"
                        sizes="(max-width: 540px) calc(100vw - 40px), (max-width: 700px) calc(100vw - 64px), (max-width: 900px) calc((100vw - 99px) / 2), (max-width: 1100px) calc((100vw - 149px) * 0.425), (max-width: 1392px) calc((100vw - 197px) * 0.425), 508px"
                        :alt="`Illustrative ${summaryName}`"
                        width="1536"
                        :height="roomImage(summaryName).height"
                        loading="lazy"
                        decoding="async"
                    />
                    <div class="checkout-summary-content">
                        <p class="eyebrow">YOUR STAY AT SEREIN</p>
                        <h2>{{ summaryName }}</h2>
                        <dl class="room-facts">
                            <div>
                                <dt>Arrival</dt>
                                <dd>{{ formatDate(summaryStay.checkIn) }}</dd>
                            </div>
                            <div>
                                <dt>Departure</dt>
                                <dd>{{ formatDate(summaryStay.checkOut) }}</dd>
                            </div>
                            <div>
                                <dt>Guests</dt>
                                <dd>{{ summaryStay.guests }} · one room</dd>
                            </div>
                        </dl>
                        <dl v-if="!pending && room" class="nightly-breakdown">
                            <div v-for="night in room.nightlyRates" :key="night.date">
                                <dt>{{ formatDate(night.date) }}</dt>
                                <dd>{{ formatVnd(night.pricePerNight) }} VND</dd>
                            </div>
                        </dl>
                        <div class="stay-total">
                            <span>Total for your stay</span
                            ><strong>{{ money(summaryTotal) }} <small>VND</small></strong>
                        </div>
                        <p class="checkout-note">
                            Local demo: the total is the sum of nightly room rates. No additional
                            taxes, fees or extras are calculated.
                        </p>
                        <RouterLink v-if="!pending" class="text-link" :to="detailLink"
                            >Change your stay</RouterLink
                        >
                        <p v-if="pending && summaryPolicy" class="checkout-note">
                            Accepted terms: {{ summaryPolicy.terms }}.
                        </p>
                    </div>
                </aside>
                <section class="checkout-form-section">
                    <template v-if="pending">
                        <h2>
                            {{
                                submitting
                                    ? 'Making room for you.'
                                    : 'Let’s check your confirmation.'
                            }}
                        </h2>
                        <p>
                            Your request is saved in this tab. Retrying checks the same reservation
                            and cannot allocate another room for this request.
                        </p>
                        <p class="checkout-note">
                            Keep this tab until a confirmed result appears. Guest details and the
                            accepted price stay fixed while the result is uncertain.
                        </p>
                        <p v-if="error" class="checkout-error" role="alert">{{ error }}</p>
                        <button
                            class="button button-dark checkout-submit"
                            :disabled="submitting"
                            @click="confirmBooking"
                        >
                            {{ submitting ? 'Confirming your stay…' : 'Retry the same request' }}
                        </button>
                    </template>
                    <form v-else @submit.prevent="confirmBooking">
                        <p class="eyebrow">THE PERSON WE’LL WELCOME</p>
                        <h2>Your details.</h2>
                        <p>Enter the lead guest’s contact details. All fields are required.</p>
                        <div class="guest-fields">
                            <label
                                >Full name<input
                                    v-model="guest.name"
                                    name="name"
                                    autocomplete="name"
                                    required
                                    maxlength="120"
                            /></label>
                            <label
                                >Email address<input
                                    v-model="guest.email"
                                    :readonly="profile !== null"
                                    name="email"
                                    type="email"
                                    autocomplete="email"
                                    required
                                    maxlength="254"
                            /></label>
                            <label
                                >Phone number<input
                                    v-model="guest.phone"
                                    name="phone"
                                    type="tel"
                                    minlength="7"
                                    autocomplete="tel"
                                    required
                                    maxlength="32"
                            /></label>
                        </div>
                        <fieldset class="guest-fields">
                            <legend>Payment method</legend>
                            <label class="terms-checkbox"
                                ><input type="radio" v-model="paymentChoice" value="HOTEL" />Pay at
                                the hotel</label
                            >
                            <label v-if="onlineEnabled" class="terms-checkbox"
                                ><input
                                    type="radio"
                                    v-model="paymentChoice"
                                    value="ONLINE_SANDBOX"
                                />Pay online with VNPAY (sandbox)</label
                            >
                            <p v-if="paymentChoice === 'ONLINE_SANDBOX'">
                                Your room will be confirmed first. Continue to the test payment from
                                your reservation.
                            </p>
                        </fieldset>
                        <div v-if="summaryPolicy" class="checkout-policy">
                            <h3>A little peace of mind.</h3>
                            <p>{{ summaryPolicy.terms }}.</p>
                            <p>
                                Cancellation deadline:
                                {{ deadline(summaryPolicy.cancellationDeadlineAt) }} · hotel time
                                (UTC+7).
                            </p>
                            <p>Review cancellation eligibility in My reservations.</p>
                        </div>
                        <label class="terms-checkbox"
                            ><input v-model="accepted" type="checkbox" required /><span
                                >I have reviewed the stay, total price and cancellation terms.</span
                            ></label
                        >
                        <p v-if="error" class="checkout-error" role="alert">{{ error }}</p>
                        <button
                            class="button button-dark checkout-submit"
                            :disabled="!accepted || submitting"
                            type="submit"
                        >
                            {{
                                paymentChoice === 'HOTEL'
                                    ? 'Confirm stay and pay at the hotel'
                                    : 'Confirm stay and continue to payment'
                            }}
                        </button>
                        <p class="checkout-note">
                            Your room is allocated only when confirmation succeeds. No card details
                            are needed.
                        </p>
                    </form>
                </section>
            </div>
        </template>
    </main>
</template>
