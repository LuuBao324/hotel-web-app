<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import { servePaymentResult } from '../../services/payment-result-channel';
import { useStaffSession } from '../../stores/staff-session';
import { StaffBookingApiError } from '../../services/staff-bookings';
import {
    paymentIntentStore,
    paymentsApi,
    type PaymentBalance,
    type PaymentIntent,
} from '../../services/payments';
import type { OnlineInput, OnlineReceipt } from '../../services/payments';

const props = defineProps<{ bookingId: string; disabled?: boolean }>();
const emit = defineEmits<{ busy: [value: boolean]; changed: [] }>();
const session = useStaffSession();
const staffId = session.state.staff?.id;
const balance = ref<PaymentBalance | null>(null);
const kind = ref<'COLLECTION' | 'REFUND'>('COLLECTION');
const formOpen = ref(false);
const method = ref<'CASH' | 'BANK_TRANSFER'>('CASH');
const amount = ref('');
const reference = ref('');
const note = ref('');
const acknowledged = ref(false);
const busy = ref(false);
const error = ref('');
const success = ref('');
const pending = ref<PaymentIntent | null>(null);
const storageBlocked = ref(false);
const admin = computed(() => session.state.staff?.role === 'ADMIN');
function openForm(action: 'COLLECTION' | 'REFUND') {
    kind.value = action;
    formOpen.value = true;
    method.value = 'CASH';
    amount.value = '';
    reference.value = '';
    note.value = '';
    acknowledged.value = false;
    success.value = '';
}
const onlineReceipt = ref<OnlineReceipt | null>(null);
const onlinePending = ref<OnlineInput | null>(null);
async function startOnline() {
    if (!permitted() || busy.value || props.disabled || pending.value || !balance.value) return;
    setBusy(true);
    error.value = '';
    onlinePending.value ??= {
        operationId: crypto.randomUUID(),
        expectedVersion: balance.value.bookingVersion,
        acknowledged: true,
    };
    try {
        const input = onlinePending.value;
        onlineReceipt.value = await session.authorized((token) =>
            paymentsApi.startOnline(token, props.bookingId, input),
        );
        onlinePending.value = null;
        await load();
    } catch (failure) {
        if (permitted())
            error.value =
                failure instanceof Error
                    ? failure.message
                    : 'The sandbox request could not be confirmed.';
        if (
            failure instanceof StaffBookingApiError &&
            failure.status >= 400 &&
            failure.status < 500
        )
            onlinePending.value = null;
    } finally {
        if (alive) setBusy(false);
    }
}
let alive = true;
let store: ReturnType<typeof paymentIntentStore> | undefined;
function permitted() {
    return alive && session.authenticated && session.state.staff?.id === staffId;
}
function money(value: string) {
    return new Intl.NumberFormat('en-GB').format(BigInt(value));
}
function time(value: string) {
    return new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh' });
}
async function load() {
    if (!permitted()) return;
    balance.value = await session.authorized((token) => paymentsApi.read(token, props.bookingId));
}
function setBusy(value: boolean) {
    busy.value = value;
    emit('busy', value);
}
async function refresh() {
    if (busy.value || props.disabled || !permitted()) return;
    setBusy(true);
    error.value = '';
    try {
        await load();
        if (permitted()) return balance.value;
    } catch (failure) {
        if (alive)
            error.value =
                failure instanceof Error ? failure.message : 'Payments could not be loaded.';
    } finally {
        if (alive) setBusy(false);
    }
}
watch(
    () => onlineReceipt.value?.attemptId,
    (attemptId, _previous, onCleanup) => {
        if (!attemptId) return;
        const stop = servePaymentResult(attemptId, async () => {
            const latest = await refresh();
            return latest?.attempts.find(({ id }) => id === attemptId);
        });
        if (stop) onCleanup(stop);
    },
);
async function submit() {
    if (
        !permitted() ||
        busy.value ||
        props.disabled ||
        storageBlocked.value ||
        !store ||
        !balance.value
    )
        return;
    error.value = '';
    success.value = '';
    try {
        if (!pending.value) {
            if (
                !acknowledged.value ||
                !/^[1-9][0-9]{0,17}$/.test(amount.value) ||
                BigInt(amount.value) >
                    BigInt(
                        kind.value === 'COLLECTION'
                            ? balance.value.outstandingVnd
                            : balance.value.netPaidVnd,
                    ) ||
                !note.value.trim() ||
                (method.value === 'BANK_TRANSFER' && !reference.value.trim())
            ) {
                error.value =
                    'Check the available balance, payment method, note and funds confirmation.';
                return;
            }
            const intent: PaymentIntent = {
                kind: kind.value,
                body: {
                    operationId: crypto.randomUUID(),
                    expectedVersion: balance.value.bookingVersion,
                    amountVnd: amount.value,
                    method: method.value,
                    note: note.value.trim(),
                    acknowledged: true,
                    ...(method.value === 'BANK_TRANSFER' && reference.value.trim()
                        ? { externalReference: reference.value.trim() }
                        : {}),
                },
            };
            store.save(intent);
            pending.value = intent;
        }
        const intent = pending.value;
        setBusy(true);
        await session.authorized((token) => paymentsApi.record(token, props.bookingId, intent));
        if (!permitted()) return;
        store.clear();
        pending.value = null;
        amount.value = '';
        reference.value = '';
        note.value = '';
        acknowledged.value = false;
        formOpen.value = false;
        success.value = intent.kind === 'COLLECTION' ? 'Payment recorded.' : 'Refund recorded.';
        try {
            await load();
        } catch {
            error.value =
                'The entry was recorded, but the balance could not be refreshed. Refresh the balance before recording more funds.';
        }
        emit('changed');
    } catch (failure) {
        if (!permitted()) return;
        error.value =
            failure instanceof Error
                ? failure.message
                : 'Payment result is unknown. Retry the saved request.';
        if (
            failure instanceof StaffBookingApiError &&
            [400, 404, 409, 415, 422].includes(failure.status) &&
            failure.code !== 'IDEMPOTENCY_CONFLICT'
        ) {
            store.clear();
            pending.value = null;
        }
    } finally {
        if (alive) setBusy(false);
    }
}
onMounted(async () => {
    try {
        if (!staffId) throw new Error('Sign in to continue.');
        store = paymentIntentStore(staffId, props.bookingId, sessionStorage);
        pending.value = store.read();
        // A write/read probe prevents submitting money records without durable retry intent.
        const key = 'hotel-payment-storage-probe';
        sessionStorage.setItem(key, '1');
        sessionStorage.removeItem(key);
    } catch {
        storageBlocked.value = true;
        error.value =
            'Payment recording is blocked. Restore tab storage or ask an administrator to review the saved request.';
    }
    await refresh();
});
onScopeDispose(() => {
    alive = false;
});
</script>

<template>
    <section class="booking-payments" aria-labelledby="payment-heading">
        <header class="workflow-heading">
            <div>
                <p class="eyebrow">PAYMENTS</p>
                <h3 id="payment-heading">Payments & balance</h3>
            </div>
            <button type="button" class="text-link" :disabled="busy || disabled" @click="refresh">
                Refresh balance
            </button>
        </header>
        <p class="chat-disclosure">
            Record money already received or returned at the hotel. This form does not initiate a
            bank transfer or card charge. Do not enter card or bank account details.
        </p>
        <p v-if="error" class="chat-error" role="alert">{{ error }}</p>
        <p v-if="storageBlocked" class="chat-error" role="alert">
            Payment recording is blocked until tab storage and any saved request are reviewed.
        </p>
        <p v-if="success" class="staff-success" role="status">{{ success }}</p>
        <template v-if="balance">
            <dl class="payment-balance-grid">
                <div>
                    <dt>Booking total</dt>
                    <dd>{{ money(balance.agreementTotalVnd) }} VND</dd>
                </div>
                <div>
                    <dt>Net paid</dt>
                    <dd>{{ money(balance.netPaidVnd) }} VND</dd>
                </div>
                <div>
                    <dt>Remaining booking balance</dt>
                    <dd>{{ money(balance.outstandingVnd) }} VND</dd>
                </div>
                <div v-if="balance.creditVnd !== '0'">
                    <dt>Credit after price change</dt>
                    <dd>{{ money(balance.creditVnd) }} VND</dd>
                </div>
            </dl>
            <p class="chat-disclosure">
                Cancellation does not calculate a settlement or automatically refund money. The
                balance uses the accepted booking total.
            </p>
            <p v-if="pending" class="booking-policy-card">
                An earlier request needs confirmation:
                {{ pending.kind === 'COLLECTION' ? 'collection' : 'refund' }} of
                {{ money(pending.body.amountVnd) }} VND. Retry uses the original request and cannot
                record it twice.
            </p>
            <div v-if="!formOpen && !pending" class="payment-action-row">
                <button
                    v-if="balance.canCollect"
                    type="button"
                    class="button button-dark"
                    :disabled="busy || disabled || storageBlocked"
                    @click="openForm('COLLECTION')"
                >
                    Record payment
                </button>
                <button
                    v-if="admin && balance.netPaidVnd !== '0'"
                    type="button"
                    class="button manage-cancel-button"
                    :disabled="busy || disabled || storageBlocked"
                    @click="openForm('REFUND')"
                >
                    Record refund
                </button>
            </div>
            <form v-if="formOpen || pending" class="payment-form" @submit.prevent="submit">
                <fieldset v-if="!pending" :disabled="busy || disabled || storageBlocked">
                    <legend>
                        {{
                            kind === 'COLLECTION'
                                ? 'Record payment received'
                                : 'Record refund issued'
                        }}
                    </legend>
                    <p class="chat-disclosure">
                        {{ kind === 'COLLECTION' ? 'Maximum payment' : 'Maximum refund' }}:
                        {{
                            money(
                                kind === 'COLLECTION' ? balance.outstandingVnd : balance.netPaidVnd,
                            )
                        }}
                        VND
                    </p>
                    <label for="payment-amount"
                        >Amount (whole VND)<input
                            id="payment-amount"
                            v-model="amount"
                            inputmode="numeric"
                            pattern="[1-9][0-9]{0,17}"
                            maxlength="18"
                            required
                    /></label>
                    <label for="payment-method"
                        >Method<select id="payment-method" v-model="method">
                            <option value="CASH">Cash</option>
                            <option value="BANK_TRANSFER">Bank transfer · verified by staff</option>
                        </select></label
                    >
                    <label v-if="method === 'BANK_TRANSFER'" for="payment-reference"
                        >Verified transaction reference<input
                            id="payment-reference"
                            v-model="reference"
                            maxlength="100"
                            required
                    /></label>
                    <label for="payment-note"
                        >Note<textarea
                            id="payment-note"
                            v-model="note"
                            maxlength="300"
                            rows="2"
                            required
                        ></textarea>
                    </label>
                    <label class="payment-confirmation"
                        ><input v-model="acknowledged" type="checkbox" required /><span
                            >I verified that these funds have already been
                            {{ kind === 'COLLECTION' ? 'received' : 'returned' }}. This records an
                            actual transaction.</span
                        ></label
                    >
                </fieldset>
                <p
                    v-if="!balance.canCollect && kind === 'COLLECTION' && !pending"
                    class="chat-disclosure"
                >
                    No new collection is available for this booking.
                </p>
                <button
                    class="button button-dark"
                    :disabled="
                        busy ||
                        disabled ||
                        storageBlocked ||
                        (!pending &&
                            ((kind === 'COLLECTION' && !balance.canCollect) ||
                                (kind === 'REFUND' && (!admin || balance.netPaidVnd === '0'))))
                    "
                >
                    {{
                        busy
                            ? 'Saving…'
                            : pending
                              ? 'Retry saved payment request'
                              : kind === 'COLLECTION'
                                ? 'Confirm payment record'
                                : 'Confirm refund record'
                    }}
                </button>
                <button
                    v-if="!pending"
                    type="button"
                    class="text-link manage-secondary"
                    :disabled="busy || disabled"
                    @click="formOpen = false"
                >
                    Cancel
                </button>
            </form>
            <h4>Payment history</h4>
            <p v-if="!balance.entries.length" class="chat-disclosure">No payments recorded.</p>
            <ol class="payment-history">
                <li v-for="entry in balance.entries" :key="entry.id">
                    <div>
                        <strong
                            >{{ entry.kind === 'COLLECTION' ? 'Received' : 'Returned' }} ·
                            {{ money(entry.amountVnd) }} VND</strong
                        ><span
                            >{{ entry.method === 'CASH' ? 'Cash' : 'Bank transfer' }} ·
                            {{ time(entry.createdAt) }}</span
                        >
                    </div>
                    <p>{{ entry.note }}</p>
                    <p v-if="entry.externalReference">Reference: {{ entry.externalReference }}</p>
                    <details>
                        <summary>Audit details</summary>
                        <small
                            >Staff {{ entry.staffUserId }} · Operation
                            {{ entry.operationId }}</small
                        >
                    </details>
                </li>
            </ol>
            <details
                v-if="balance.onlineAvailable || balance.attempts.length"
                class="manage-detail sandbox-checkout"
            >
                <summary>VNPAY Sandbox · Test payment</summary>
                <p>
                    Test transactions are separate from actual funds received. Sandbox success does
                    not settle the real balance above.
                </p>
                <p>Sandbox payments confirmed: {{ money(balance.sandboxPaidVnd) }} VND</p>
                <p v-if="!balance.onlineAvailable">
                    VNPAY Sandbox is not configured on this server.
                </p>
                <button
                    v-else
                    class="button button-dark"
                    type="button"
                    :disabled="busy || disabled || Boolean(pending)"
                    @click="startOnline"
                >
                    {{ onlinePending ? 'Retry sandbox request' : 'Create sandbox payment link' }}
                </button>
                <p v-if="onlineReceipt">
                    <a
                        v-if="onlineReceipt.status === 'PENDING'"
                        :href="onlineReceipt.paymentUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-link"
                        >Open VNPAY Sandbox · {{ money(onlineReceipt.amountVnd) }} VND ↗</a
                    ><span v-else>Request status: {{ onlineReceipt.status }}</span>
                </p>
                <ul>
                    <li v-for="attempt in balance.attempts" :key="attempt.id">
                        {{ attempt.status }} · {{ money(attempt.amountVnd) }} VND<span
                            v-if="attempt.requiresReview"
                        >
                            · Staff review required</span
                        >
                    </li>
                </ul>
            </details>
        </template>
    </section>
</template>
