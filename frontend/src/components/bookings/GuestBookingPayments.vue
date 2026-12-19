<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import type { GuestPaymentSummary } from '../../services/guest-payment-api';
const props = defineProps<{
    read: () => Promise<GuestPaymentSummary>;
    disabled?: boolean;
    cancelled?: boolean;
}>();
const summary = ref<GuestPaymentSummary | null>(null);
const outstanding = computed(() => {
    if (!summary.value) return 0n;
    const remaining = BigInt(summary.value.totalVnd) - BigInt(summary.value.netPaidVnd);
    return remaining > 0n ? remaining : 0n;
});
const busy = ref(false);
const error = ref('');
let alive = true;
function money(value: string) {
    return new Intl.NumberFormat('en-GB').format(BigInt(value));
}
async function refresh() {
    if (busy.value || props.disabled) return;
    busy.value = true;
    error.value = '';
    try {
        const result = await props.read();
        if (alive) {
            summary.value = result;
            return result;
        }
    } catch (failure) {
        if (alive)
            error.value =
                failure instanceof Error ? failure.message : 'Payment status could not be loaded.';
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
onMounted(() => {
    loadWhenReady();
});
watch(() => props.disabled, loadWhenReady);
onScopeDispose(() => {
    alive = false;
});
</script>
<template>
    <section class="manage-panel manage-payment-card" aria-labelledby="guest-payments-title">
        <header class="workflow-heading">
            <h3 id="guest-payments-title">Payment summary</h3>
            <button type="button" class="text-link" :disabled="busy || disabled" @click="refresh">
                Refresh payment status
            </button>
        </header>
        <p v-if="error" class="chat-error" role="alert">{{ error }}</p>
        <p
            v-if="summary && summary.sandboxPaidVnd !== '0'"
            class="manage-payment-success"
            role="status"
        >
            Sandbox payment confirmed · {{ money(summary.sandboxPaidVnd) }} VND
        </p>
        <p v-if="!summary && busy" role="status">Loading payment details…</p>
        <template v-if="summary">
            <dl class="payment-balance-grid">
                <div>
                    <dt>Booking total</dt>
                    <dd>{{ money(summary.totalVnd) }} VND</dd>
                </div>
                <div v-if="summary.serviceChargesVnd !== '0'">
                    <dt>Service charges included</dt>
                    <dd>{{ money(summary.serviceChargesVnd) }} VND</dd>
                </div>
                <div>
                    <dt>Paid to hotel</dt>
                    <dd>{{ money(summary.netPaidVnd) }} VND</dd>
                </div>
                <div v-if="!cancelled">
                    <dt>Amount due at hotel</dt>
                    <dd>{{ money(outstanding.toString()) }} VND</dd>
                </div>
            </dl>
            <p v-if="cancelled">For any remaining payment or refund, contact the hotel.</p>
            <p v-else-if="BigInt(summary.netPaidVnd) > BigInt(summary.totalVnd)">
                The hotel has recorded more than the current booking total. Contact the hotel about
                the difference.
            </p>
        </template>
    </section>
</template>
