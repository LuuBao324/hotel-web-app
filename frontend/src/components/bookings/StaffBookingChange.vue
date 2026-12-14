<script setup lang="ts">
import DatePicker from '../ui/DatePicker.vue';
import { hotelToday } from '../../utils/stay';
import { onScopeDispose, ref, watch } from 'vue';
import { useStaffSession } from '../../stores/staff-session';
import { StaffBookingApiError, type StaffBookingDetail } from '../../services/staff-bookings';
import { bookingChangesApi, type BookingChangeRequest } from '../../services/booking-changes';
function formatVnd(value: string): string {
    return new Intl.NumberFormat('en-US').format(BigInt(value));
}

const props = defineProps<{ booking: StaffBookingDetail; disabled?: boolean }>();
const emit = defineEmits<{ busy: [value: boolean]; reload: []; completed: [] }>();
const session = useStaffSession();
const actorId = session.state.staff?.id;
const checkIn = ref(props.booking.checkIn);
const checkOut = ref(props.booking.checkOut);
const reason = ref('');
const accepted = ref(false);
const busy = ref(false);
const stale = ref(false);
const error = ref('');
const quote = ref<Awaited<ReturnType<typeof bookingChangesApi.quote>> | null>(null);
const pending = ref<BookingChangeRequest | null>(null);
let alive = true;
const current = () => alive && session.authenticated && session.state.staff?.id === actorId;
watch(busy, (value) => emit('busy', value), { flush: 'sync' });
watch([checkIn, checkOut], () => {
    quote.value = null;
    accepted.value = false;
});
onScopeDispose(() => {
    alive = false;
    emit('busy', false);
});
async function review() {
    if (busy.value || props.disabled || pending.value || stale.value || !current()) return;
    busy.value = true;
    error.value = '';
    quote.value = null;
    accepted.value = false;
    try {
        const result = await session.authorized((token) =>
            bookingChangesApi.quote(token, props.booking.id, checkIn.value, checkOut.value),
        );
        if (!current()) return;
        if (result.expectedVersion !== props.booking.version) {
            stale.value = true;
            error.value = 'This booking changed. Reload before reviewing another quote.';
            return;
        }
        quote.value = result;
    } catch (failure) {
        if (current())
            error.value =
                failure instanceof Error ? failure.message : 'The change could not be quoted.';
    } finally {
        if (alive) busy.value = false;
    }
}
async function save() {
    if (busy.value || props.disabled || stale.value || !current()) return;
    if (!pending.value) {
        if (
            !quote.value ||
            !accepted.value ||
            !reason.value.trim() ||
            reason.value.trim().length > 300
        )
            return;
        pending.value = {
            operationId: crypto.randomUUID(),
            expectedVersion: quote.value.expectedVersion,
            checkIn: quote.value.snapshot.checkIn,
            checkOut: quote.value.snapshot.checkOut,
            reviewedQuoteDigest: quote.value.quoteDigest,
            guestConfirmed: true,
            reason: reason.value.trim(),
        };
    }
    const body = pending.value;
    busy.value = true;
    error.value = '';
    try {
        await session.authorized((token) => bookingChangesApi.apply(token, props.booking.id, body));
        if (current()) {
            pending.value = null;
            busy.value = false;
            emit('completed');
        }
    } catch (failure) {
        if (current()) {
            error.value =
                failure instanceof Error
                    ? failure.message
                    : 'The change result is unknown. Reload the booking.';
            if (failure instanceof StaffBookingApiError && failure.code !== 'RESULT_UNKNOWN') {
                pending.value = null;
                quote.value = null;
                accepted.value = false;
                stale.value =
                    failure.code === 'BOOKING_CHANGED' || failure.code === 'INVALID_BOOKING_STATE';
            }
        }
    } finally {
        if (alive) busy.value = false;
    }
}
</script>

<template>
    <section
        v-if="booking.status === 'CONFIRMED'"
        class="booking-cancellation"
        aria-labelledby="stay-change-title"
    >
        <h3 id="stay-change-title">Change stay dates</h3>
        <p>
            Available before the accepted cancellation deadline. Review current rates and obtain the
            guest's acceptance. A successful change removes the physical-room assignment; assign a
            room again for the new dates.
        </p>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <form @submit.prevent="review">
            <fieldset :disabled="busy || disabled || session.busy || stale || !!pending">
                <div class="guest-fields">
                    <DatePicker
                        v-model:start="checkIn"
                        v-model:end="checkOut"
                        label="New stay dates"
                        start-label="New arrival"
                        end-label="New departure"
                        :min-date="hotelToday()"
                        :max-days="30"
                    />
                </div>
                <button class="text-link" type="submit">Review new quote</button>
            </fieldset>
        </form>
        <form v-if="quote" @submit.prevent="save">
            <fieldset :disabled="busy || disabled || session.busy || stale || !!pending">
                <p>
                    <strong>{{ quote.snapshot.checkIn }} → {{ quote.snapshot.checkOut }}</strong>
                </p>
                <ul>
                    <li v-for="night in quote.snapshot.nightlyRates" :key="night.date">
                        {{ night.date }} · {{ formatVnd(night.priceVnd) }} VND
                    </li>
                </ul>
                <p>
                    Current accepted total: {{ formatVnd(booking.totalVnd) }} VND<br />New accepted
                    total: <strong>{{ formatVnd(quote.snapshot.totalVnd) }} VND</strong>
                </p>
                <p>
                    {{ quote.snapshot.policy.terms }}<br />New cancellation deadline:
                    {{
                        new Date(quote.snapshot.cancellationDeadlineAt).toLocaleString('en-GB', {
                            timeZone: 'Asia/Ho_Chi_Minh',
                        })
                    }}
                    (hotel time).
                </p>
                <div class="guest-fields">
                    <label
                        >Reason / guest request<textarea
                            v-model="reason"
                            required
                            maxlength="300"
                            rows="3"
                        ></textarea></label
                    ><label class="cancellation-ack"
                        ><input v-model="accepted" type="checkbox" required /> The guest accepted
                        these dates, nightly rates, total and cancellation policy.</label
                    >
                </div>
                <p class="checkout-note">
                    No payment or refund is recorded. Inform the guest of this change; an automatic
                    amendment email is not sent.
                </p>
                <button class="button button-dark" type="submit">Confirm date change</button>
            </fieldset>
        </form>
        <button
            v-if="pending"
            class="button button-dark"
            :disabled="busy || disabled || session.busy"
            @click="save"
        >
            Retry the same change
        </button>
        <button
            class="text-link"
            :disabled="busy || disabled || session.busy"
            @click="emit('reload')"
        >
            Reload booking details
        </button>
    </section>
</template>
