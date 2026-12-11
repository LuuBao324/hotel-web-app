<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue';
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
    setBusy(true);
    error.value = '';
    try {
        await load();
    } catch (failure) {
        if (alive)
            error.value =
                failure instanceof Error ? failure.message : 'Payments could not be loaded.';
    } finally {
        if (alive) setBusy(false);
    }
}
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
                !note.value.trim() ||
                (method.value === 'BANK_TRANSFER' && !reference.value.trim())
            ) {
                error.value = 'Review the amount, method, note and funds confirmation.';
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
                    ...(reference.value.trim()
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
        success.value = 'Payment entry recorded.';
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
                    <dt>Accepted total</dt>
                    <dd>{{ money(balance.agreementTotalVnd) }} VND</dd>
                </div>
                <div>
                    <dt>Net received</dt>
                    <dd>{{ money(balance.netPaidVnd) }} VND</dd>
                </div>
                <div>
                    <dt>Agreement balance</dt>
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
            <form class="payment-form" @submit.prevent="submit">
                <fieldset :disabled="busy || disabled || Boolean(pending) || storageBlocked">
                    <legend>Record funds</legend>
                    <label for="payment-kind"
                        >Entry type<select id="payment-kind" v-model="kind">
                            <option value="COLLECTION">Money received</option>
                            <option v-if="admin" value="REFUND">Money returned · Admin</option>
                        </select></label
                    >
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
                    <label for="payment-reference"
                        >Transaction reference
                        {{ method === 'BANK_TRANSFER' ? '(required)' : '(optional)'
                        }}<input
                            id="payment-reference"
                            v-model="reference"
                            maxlength="100"
                            :required="method === 'BANK_TRANSFER'"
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
                              : 'Record payment entry'
                    }}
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
                    <small
                        >Recorded by staff {{ entry.staffUserId.slice(0, 8) }} ·
                        {{ entry.operationId.slice(0, 8) }}</small
                    >
                </li>
            </ol>
            <section class="booking-policy-card" aria-label="VNPAY Sandbox">
                <h4>Online payment · Sandbox</h4>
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
            </section>
        </template>
    </section>
</template>
