<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import type { GuestPaymentSummary } from '../../services/guest-payment-api';
import type { OnlineInput, OnlineReceipt } from '../../services/payments';
import { GuestBookingApiError } from '../../services/guest-booking-api';
import { servePaymentResult } from '../../services/payment-result-channel';
const props = defineProps<{
    read: () => Promise<GuestPaymentSummary>;
    start: (input: OnlineInput) => Promise<OnlineReceipt>;
    disabled?: boolean;
    cancelled?: boolean;
}>();
const summary = ref<GuestPaymentSummary | null>(null);
const receipt = ref<OnlineReceipt | null>(null);
const pending = ref<OnlineInput | null>(null);
const outstanding = computed(() => {
    if (!summary.value) return 0n;
    const remaining = BigInt(summary.value.totalVnd) - BigInt(summary.value.netPaidVnd);
    return remaining > 0n ? remaining : 0n;
});
const activeAttempt = computed(() =>
    summary.value?.attempts.find(({ status }) => status === 'PENDING'),
);
const canResume = computed(() => {
    const prepared = receipt.value;
    if (!prepared || prepared.status !== 'PENDING' || props.cancelled) return false;
    const current = summary.value?.attempts.find(({ id }) => id === prepared.attemptId);
    return (!current || current.status === 'PENDING') && !current?.requiresReview;
});
const checkoutUrl = computed(() => (canResume.value ? receipt.value?.paymentUrl : undefined));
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
watch(
    () => receipt.value?.attemptId,
    (attemptId, _previous, onCleanup) => {
        if (!attemptId) return;
        const stop = servePaymentResult(attemptId, async () => {
            const latest = await refresh();
            return latest?.attempts.find(({ id }) => id === attemptId);
        });
        if (stop) onCleanup(stop);
    },
);
async function start() {
    if (busy.value || props.disabled || props.cancelled || !summary.value) return;
    if (!pending.value && (!summary.value.canStart || activeAttempt.value || canResume.value))
        return;
    // Reserve a tab during the click so browsers can allow it before the API responds.
    const checkout = window.open('about:blank', '_blank');
    if (checkout) checkout.opener = null;
    let opened = false;
    let refreshAfter = false;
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
            refreshAfter = true;
            if (result.status === 'PENDING' && checkout && !checkout.closed) {
                checkout.location.replace(result.paymentUrl);
                opened = true;
            }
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
        ) {
            pending.value = null;
            refreshAfter = failure.status === 409;
        }
    } finally {
        if (!opened) checkout?.close();
        if (alive) {
            busy.value = false;
            if (refreshAfter) {
                const checkoutError = error.value;
                await refresh();
                if (alive && checkoutError) error.value = checkoutError;
            }
        }
    }
}
function onReturn() {
    if (document.visibilityState === 'visible' && (canResume.value || activeAttempt.value))
        void refresh();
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
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
});
watch(() => props.disabled, loadWhenReady);
onScopeDispose(() => {
    alive = false;
    window.removeEventListener('focus', onReturn);
    document.removeEventListener('visibilitychange', onReturn);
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
            <details
                v-if="summary.onlineAvailable || summary.attempts.length"
                class="manage-detail sandbox-checkout"
            >
                <summary>VNPAY Sandbox · Test payment</summary>
                <p>
                    Use VNPAY test details only. Test payments do not reduce the amount due at the
                    hotel.
                </p>
                <p v-if="activeAttempt" role="status">
                    Waiting for VNPAY to confirm the test payment.
                </p>
                <a
                    v-if="checkoutUrl"
                    :href="checkoutUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-link"
                    >Reopen VNPAY Sandbox ↗</a
                >
                <button
                    v-else-if="
                        summary.onlineAvailable &&
                        !cancelled &&
                        (pending || (summary.canStart && !activeAttempt))
                    "
                    class="button button-dark"
                    type="button"
                    :disabled="busy || disabled"
                    @click="start"
                >
                    {{
                        pending
                            ? 'Retry test checkout'
                            : `Pay ${money(summary.sandboxRemainingVnd)} VND in sandbox ↗`
                    }}
                </button>
                <ul
                    v-if="summary.attempts.length"
                    class="sandbox-attempts"
                    aria-label="Sandbox payment history"
                >
                    <li v-for="attempt in summary.attempts" :key="attempt.id">
                        {{
                            {
                                PENDING: 'Pending',
                                SUCCEEDED: 'Confirmed',
                                FAILED: 'Failed',
                                EXPIRED: 'Expired',
                            }[attempt.status]
                        }}
                        · {{ money(attempt.amountVnd) }} VND<span v-if="attempt.requiresReview">
                            · Hotel review required</span
                        >
                    </li>
                </ul>
            </details>
        </template>
    </section>
</template>
