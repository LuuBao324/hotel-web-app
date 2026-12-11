<script setup lang="ts">
import { onMounted, onScopeDispose, ref, watch } from 'vue';
import type { GuestPaymentSummary } from '../../services/guest-payment-api';
import type { OnlineInput, OnlineReceipt } from '../../services/payments';
import { GuestBookingApiError } from '../../services/guest-booking-api';
const props = defineProps<{
    read: () => Promise<GuestPaymentSummary>;
    start: (input: OnlineInput) => Promise<OnlineReceipt>;
    disabled?: boolean;
}>();
const summary = ref<GuestPaymentSummary | null>(null);
const receipt = ref<OnlineReceipt | null>(null);
const pending = ref<OnlineInput | null>(null);
const acknowledged = ref(false);
const busy = ref(false);
const error = ref('');
let alive = true;
function money(value: string) {
    return new Intl.NumberFormat('en-GB').format(BigInt(value));
}
async function refresh() {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
        const result = await props.read();
        if (alive) summary.value = result;
    } catch (failure) {
        if (alive)
            error.value =
                failure instanceof Error ? failure.message : 'Payment status could not be loaded.';
    } finally {
        if (alive) busy.value = false;
    }
}
async function start() {
    if (busy.value || props.disabled || !summary.value || !acknowledged.value) return;
    busy.value = true;
    error.value = '';
    pending.value ??= {
        operationId: crypto.randomUUID(),
        expectedVersion: summary.value.bookingVersion,
        acknowledged: true,
    };
    try {
        const result = await props.start(pending.value);
        if (alive) {
            receipt.value = result;
            pending.value = null;
        }
    } catch (failure) {
        if (alive)
            error.value =
                failure instanceof Error
                    ? failure.message
                    : 'The sandbox request is unconfirmed. Retry the same request.';
        if (
            failure instanceof GuestBookingApiError &&
            failure.status >= 400 &&
            failure.status < 500
        )
            pending.value = null;
    } finally {
        if (alive) busy.value = false;
    }
}
let initialReadStarted = false;
function loadWhenReady() {
    if (!props.disabled && !initialReadStarted) {
        initialReadStarted = true;
        void refresh();
    }
}
onMounted(loadWhenReady);
watch(() => props.disabled, loadWhenReady);
onScopeDispose(() => {
    alive = false;
});
</script>
<template>
    <section class="manage-rates" aria-labelledby="guest-payments-title">
        <h3 id="guest-payments-title">Payments</h3>
        <p v-if="error" class="chat-error" role="alert">{{ error }}</p>
        <button type="button" class="text-link" :disabled="busy || disabled" @click="refresh">
            Refresh payment status
        </button>
        <template v-if="summary">
            <p>Funds recorded by the hotel: {{ money(summary.netPaidVnd) }} VND</p>
            <div class="booking-policy-card">
                <h4>Try online payment · VNPAY Sandbox</h4>
                <p>
                    This is a test environment. Use VNPAY test payment details only. Sandbox results
                    do not pay the real hotel balance.
                </p>
                <p>
                    Sandbox confirmed: {{ money(summary.sandboxPaidVnd) }} VND · Remaining to
                    simulate: {{ money(summary.sandboxRemainingVnd) }} VND
                </p>
                <p v-if="!summary.onlineAvailable">
                    Sandbox payments are not configured on this server.
                </p>
                <template v-else>
                    <label class="payment-confirmation"
                        ><input
                            v-model="acknowledged"
                            type="checkbox"
                            :disabled="busy || disabled"
                        /><span
                            >I understand this is a sandbox test, with no real funds.</span
                        ></label
                    >
                    <button
                        class="button button-dark"
                        type="button"
                        :disabled="busy || disabled || !acknowledged || !summary.canStart"
                        @click="start"
                    >
                        {{ pending ? 'Retry sandbox request' : 'Prepare sandbox payment' }}
                    </button>
                </template>
                <p v-if="receipt">
                    <a
                        v-if="receipt.status === 'PENDING'"
                        :href="receipt.paymentUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-link"
                        >Open VNPAY Sandbox ↗</a
                    ><span v-else>Payment request: {{ receipt.status }}</span>
                </p>
                <ul>
                    <li v-for="attempt in summary.attempts" :key="attempt.id">
                        {{ attempt.status }} · {{ money(attempt.amountVnd) }} VND<span
                            v-if="attempt.requiresReview"
                        >
                            · Hotel review required</span
                        >
                    </li>
                </ul>
                <p class="manage-small">
                    The checkout opens in another tab. Keep this tab open and refresh payment status
                    when you return. A redirect alone does not confirm payment.
                </p>
            </div>
        </template>
    </section>
</template>
