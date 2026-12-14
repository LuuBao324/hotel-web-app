<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { fetchCheckoutStatus } from '../../services/bookings';
import { discardCheckout } from '../../services/booking-attempt';
import {
    paymentResultChannel,
    readPaymentResult,
    type PaymentResult,
} from '../../services/payment-result-channel';

const result = ref<PaymentResult | null>(null);
const checking = ref(false);
const checkout = ref(false);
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
    if (!attemptId) return;
    const latest = await fetchCheckoutStatus(attemptId).catch(() => null);
    if (!alive) return;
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
                    Your booking is confirmed. We’ve queued the confirmation email with a link to
                    your reservation.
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
                    The booking was not confirmed. Choose your stay again to check current
                    availability.
                </p>
                <p v-else-if="result?.status === 'FAILED' || result?.status === 'EXPIRED'">
                    Review the payment history in your booking.
                </p>
                <p v-else-if="checking">Waiting for the server to confirm the test payment.</p>
                <p v-else>Check the latest status in the booking tab you used to start checkout.</p>
            </div>
            <RouterLink
                v-if="checkout && result?.status === 'SUCCEEDED' && !result.requiresReview"
                class="button button-dark"
                to="/manage-booking"
            >
                Manage booking
            </RouterLink>
            <RouterLink
                v-if="
                    checkout &&
                    (result?.status === 'FAILED' || result?.status === 'EXPIRED') &&
                    !result.requiresReview
                "
                class="button button-dark"
                to="/#plan-stay"
                @click="startNewSearch"
            >
                Search rooms
            </RouterLink>
            <button
                v-if="attemptId && !checking && (!result || result.status === 'PENDING')"
                type="button"
                class="button button-dark"
                @click="readStatus"
            >
                Refresh payment status
            </button>
            <button
                v-if="!checkout"
                type="button"
                class="button button-dark"
                @click="returnToBooking"
            >
                Close checkout tab
            </button>
            <p v-if="!checkout" class="manage-small">
                If this tab stays open, switch back to your booking tab.
            </p>
            <p v-if="!result && !checking" class="manage-small">
                Already closed the original tab?
                <RouterLink to="/manage-booking" class="text-link"
                    >Find your booking again</RouterLink
                >.
            </p>
        </section>
    </main>
</template>
