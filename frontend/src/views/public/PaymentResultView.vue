<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue';
import { RouterLink } from 'vue-router';
import {
    paymentResultChannel,
    readPaymentResult,
    type PaymentResult,
} from '../../services/payment-result-channel';

const result = ref<PaymentResult | null>(null);
const checking = ref(false);
let channel: BroadcastChannel | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
const title = computed(() => {
    if (result.value?.requiresReview) return 'Hotel review required';
    switch (result.value?.status) {
        case 'SUCCEEDED':
            return 'Test payment confirmed';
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
onMounted(() => {
    const match = /^#attempt=([0-9a-f-]{36})$/.exec(window.location.hash);
    if (!match) return;
    channel = paymentResultChannel(match[1]);
    if (!channel) return;
    checking.value = true;
    channel.onmessage = (event: MessageEvent<unknown>) => {
        const status = readPaymentResult(event.data);
        if (!status) return;
        result.value = status;
        if (status.status !== 'PENDING' || status.requiresReview) stopChecking();
    };
    let checks = 1;
    channel.postMessage('read-status');
    timer = setInterval(() => {
        if (checks >= 10) return stopChecking();
        checks++;
        channel?.postMessage('read-status');
    }, 2000);
});
onScopeDispose(() => {
    clearInterval(timer);
    channel?.close();
});
function returnToBooking() {
    window.close();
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
                <p v-else-if="result?.status === 'SUCCEEDED'">
                    We received confirmation from VNPAY. Your actual hotel balance is shown
                    separately in your booking.
                </p>
                <p v-else-if="result?.status === 'FAILED' || result?.status === 'EXPIRED'">
                    You can review the payment history and try again from your booking.
                </p>
                <p v-else-if="checking">Waiting for the server to confirm the test payment.</p>
                <p v-else>Check the latest status in the booking tab you used to start checkout.</p>
            </div>
            <button type="button" class="button button-dark" @click="returnToBooking">
                Close checkout tab
            </button>
            <p class="manage-small">If this tab stays open, switch back to your booking tab.</p>
            <p v-if="!result && !checking" class="manage-small">
                Already closed the original tab?
                <RouterLink to="/manage-booking" class="text-link"
                    >Find your booking again</RouterLink
                >.
            </p>
        </section>
    </main>
</template>
