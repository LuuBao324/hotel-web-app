<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { fetchCheckoutStatus } from '../../services/bookings';
import { discardCheckout, readCheckoutReturn } from '../../services/booking-attempt';
import { formatDate, formatVnd, stayFromQuery, staySearchParams } from '../../utils/stay';
import {
    paymentResultChannel,
    readPaymentResult,
    type PaymentResult,
} from '../../services/payment-result-channel';

const result = ref<PaymentResult | null>(null);
const checking = ref(false);
const checkout = ref(false);
const reading = ref(false);
const saved = ref<ReturnType<typeof readCheckoutReturn>>(null);
const primaryManage = computed(() =>
    saved.value?.owned
        ? { name: 'owned-reservation', params: { id: saved.value.receipt.bookingId } }
        : { name: 'booking-email' },
);
const searchAgain = computed(() => {
    const candidate = saved.value
        ? staySearchParams(saved.value.summary, saved.value.summary.roomCount ?? 1)
        : {};
    return { name: 'stay-search', query: stayFromQuery(candidate) ? candidate : {} };
});
let channel: BroadcastChannel | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let attemptId: string | undefined;
let alive = true;
const title = computed(() => {
    if (result.value?.requiresReview) return 'Hotel review required';
    switch (result.value?.status) {
        case 'SUCCEEDED':
            return checkout.value ? 'Your stay is confirmed' : 'Test payment confirmed';
        case 'FAILED':
            return 'Test payment unsuccessful';
        case 'EXPIRED':
            return 'Test payment expired';
        default:
            if (checking.value) return 'Checking your payment';
            return result.value?.status === 'PENDING' ? 'Test payment pending' : 'Back from VNPAY';
    }
});

function stopChecking() {
    clearInterval(timer);
    checking.value = false;
}
async function readStatus() {
    if (!attemptId || reading.value) return;
    reading.value = true;
    const latest = await fetchCheckoutStatus(attemptId).catch(() => null);
    if (!alive) return;
    reading.value = false;
    if (latest) {
        checkout.value = true;
        result.value = latest;
        if (latest.status !== 'PENDING' || latest.requiresReview) stopChecking();
    } else {
        channel?.postMessage('read-status');
    }
}
onMounted(() => {
    const match = /^#attempt=([0-9a-f-]{36})$/.exec(window.location.hash);
    if (!match) return;
    attemptId = match[1];
    if (attemptId) saved.value = readCheckoutReturn(attemptId);
    channel = paymentResultChannel(attemptId);
    checking.value = true;
    if (channel)
        channel.onmessage = (event: MessageEvent<unknown>) => {
            const status = readPaymentResult(event.data);
            if (!status) return;
            result.value = status;
            if (status.status !== 'PENDING' || status.requiresReview) stopChecking();
        };
    let checks = 1;
    void readStatus();
    timer = setInterval(() => {
        if (checks >= 10) return stopChecking();
        checks++;
        void readStatus();
    }, 2000);
});
onScopeDispose(() => {
    alive = false;
    clearInterval(timer);
    channel?.close();
});
function returnToBooking() {
    window.close();
}
function startNewSearch() {
    if (attemptId) discardCheckout(attemptId);
}
</script>

<template>
    <main id="main-content" class="manage-page page-width">
        <section class="manage-panel payment-result-panel" aria-labelledby="payment-result-title">
            <p class="eyebrow">VNPAY SANDBOX</p>
            <div role="status" aria-live="polite">
                <span
                    v-if="result?.status === 'SUCCEEDED' && !result.requiresReview"
                    class="confirmation-mark"
                    aria-hidden="true"
                    >✓</span
                >
                <h1 id="payment-result-title">{{ title }}</h1>
                <p v-if="result?.requiresReview">Contact the hotel to review this test payment.</p>
                <p v-else-if="checkout && result?.status === 'SUCCEEDED'">
                    Your booking is confirmed. Check your email for a link to your reservation.
                </p>
                <p v-else-if="result?.status === 'SUCCEEDED'">
                    We received confirmation from VNPAY. Your actual hotel balance is shown
                    separately in your booking.
                </p>
                <p
                    v-else-if="
                        checkout && (result?.status === 'FAILED' || result?.status === 'EXPIRED')
                    "
                >
                    Your stay was not confirmed. Check current availability to try again.
                </p>
                <p v-else-if="result?.status === 'FAILED' || result?.status === 'EXPIRED'">
                    Review the payment history in your booking.
                </p>
                <p v-else-if="checking">Waiting for the server to confirm the test payment.</p>
                <p v-else>Check the latest status in the booking tab you used to start checkout.</p>
            </div>
            <dl
                v-if="checkout && result?.status === 'SUCCEEDED' && !result.requiresReview && saved"
                class="payment-summary"
            >
                <div>
                    <dt>Booking reference</dt>
                    <dd>{{ saved.receipt.reference }}</dd>
                </div>
                <div>
                    <dt>Stay</dt>
                    <dd>
                        {{ formatDate(saved.summary.checkIn) }} –
                        {{ formatDate(saved.summary.checkOut, true) }}
                    </dd>
                </div>
                <div>
                    <dt>Booking total</dt>
                    <dd>{{ formatVnd(BigInt(saved.receipt.totalVnd)) }} VND</dd>
                </div>
            </dl>
            <div class="payment-actions">
                <RouterLink
                    v-if="checkout && result?.status === 'SUCCEEDED' && !result.requiresReview"
                    class="button button-dark"
                    :to="primaryManage"
                    >{{ saved?.owned ? 'Open reservation' : 'Manage booking by email' }}</RouterLink
                >
                <RouterLink
                    v-if="
                        checkout &&
                        (result?.status === 'FAILED' || result?.status === 'EXPIRED') &&
                        !result.requiresReview
                    "
                    class="button button-dark"
                    :to="searchAgain"
                    @click="startNewSearch"
                    >Check rooms again</RouterLink
                >
                <button
                    v-if="
                        attemptId &&
                        !checking &&
                        (!result || result.status === 'PENDING') &&
                        !result?.requiresReview
                    "
                    type="button"
                    class="button button-dark"
                    :disabled="reading"
                    @click="readStatus"
                >
                    {{ reading ? 'Checking…' : 'Refresh payment status' }}
                </button>
                <button
                    v-if="!checkout"
                    type="button"
                    class="button button-outline"
                    @click="returnToBooking"
                >
                    Close checkout tab
                </button>
                <RouterLink
                    v-if="!result && !checking"
                    :to="{ name: 'booking-email' }"
                    class="button button-outline"
                >
                    Find a booking by email
                </RouterLink>
            </div>
            <p v-if="!checkout" class="manage-small">
                If this tab stays open, switch back to your booking tab.
            </p>
        </section>
    </main>
</template>

<style scoped>
.payment-summary {
    display: grid;
    gap: 0.65rem;
    margin-block: 1.25rem;
    padding-block: 1rem;
    border-block: 1px solid var(--line);
}
.payment-summary > div {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.4rem 1rem;
}
.payment-summary dd {
    margin: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
}
.payment-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-block: 1rem;
}
</style>
