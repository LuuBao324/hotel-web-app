<script setup lang="ts">
import { onScopeDispose, ref, watch } from 'vue';
import { useStaffSession } from '../../stores/staff-session';
import type { BookingStatus } from '../../services/booking-status';
import {
    staffBookingsApi,
    type CancellationPreview,
    type CancellationReceipt,
} from '../../services/staff-bookings';

const props = defineProps<{ bookingId: string; status: BookingStatus; disabled?: boolean }>();
const emit = defineEmits<{
    cancelled: [receipt: CancellationReceipt];
    reload: [];
    busy: [value: boolean];
}>();
const session = useStaffSession();
const staffId = session.state.staff?.id;
const preview = ref<CancellationPreview | null>(null);
const busy = ref(false);
const uncertain = ref(false);
const error = ref('');
const reason = ref('');
const acknowledged = ref(false);
let alive = true;
onScopeDispose(() => {
    alive = false;
    emit('busy', false);
});
watch(busy, (value) => emit('busy', value), { flush: 'sync' });
function current(): boolean {
    return alive && session.authenticated && session.state.staff?.id === staffId;
}
async function review(): Promise<void> {
    if (busy.value || props.disabled || session.busy || !current() || uncertain.value) return;
    busy.value = true;
    error.value = '';
    acknowledged.value = false;
    preview.value = null;
    try {
        const result = await session.authorized((token) =>
            staffBookingsApi.cancellationPreview(token, props.bookingId),
        );
        if (current()) preview.value = result;
    } catch (value) {
        if (current())
            error.value =
                value instanceof Error ? value.message : 'The cancellation could not be reviewed.';
    } finally {
        if (alive) busy.value = false;
    }
}
async function cancel(): Promise<void> {
    const reviewed = preview.value;
    if (
        !reviewed?.canCancel ||
        props.disabled ||
        busy.value ||
        session.busy ||
        !current() ||
        uncertain.value ||
        !acknowledged.value
    )
        return;
    const trimmed = reason.value.trim();
    if (!trimmed || trimmed.length > 500) {
        error.value = 'Enter a cancellation reason from 1 to 500 characters.';
        return;
    }
    busy.value = true;
    error.value = '';
    try {
        const receipt = await session.authorized((token) =>
            staffBookingsApi.cancel(token, reviewed.bookingId, trimmed),
        );
        if (current()) emit('cancelled', receipt);
    } catch (value) {
        if (current()) {
            error.value =
                value instanceof Error
                    ? value.message
                    : 'The cancellation result is unknown. Reload this booking.';
            uncertain.value = true;
        }
    } finally {
        if (alive) busy.value = false;
    }
}
function hotelTime(value: string): string {
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'medium',
        timeStyle: 'short',
    }).format(new Date(value));
}
</script>

<template>
    <section class="booking-cancellation" aria-labelledby="cancellation-title">
        <h3 id="cancellation-title">Cancellation</h3>
        <p v-if="status === 'CANCELLED'">
            This booking is already cancelled. Its accepted prices and history are retained.
        </p>
        <p v-else-if="status !== 'CONFIRMED'">
            Cancellation is unavailable for this booking state.
        </p>
        <template v-else>
            <p>
                Review the accepted deadline before cancelling. Both staff roles follow the same
                policy.
            </p>
            <p v-if="error" class="form-error" role="alert">{{ error }}</p>
            <button
                v-if="!preview && !uncertain"
                class="text-link"
                :disabled="busy || session.busy"
                @click="review"
            >
                {{ busy ? 'Reviewing…' : 'Review cancellation' }}
            </button>
            <template v-if="preview">
                <p>
                    <strong>{{ preview.reference }}</strong>
                </p>
                <p>Accepted deadline: {{ hotelTime(preview.deadlineAt) }} (hotel time).</p>
                <p v-if="!preview.canCancel" role="status">
                    {{
                        preview.unavailableReason === 'ALREADY_CANCELLED'
                            ? 'This booking has already been cancelled. Reload its details.'
                            : 'The accepted cancellation deadline has passed. Cancellation is unavailable.'
                    }}
                </p>
                <form v-else @submit.prevent="cancel">
                    <fieldset :disabled="busy || session.busy || uncertain">
                        <p>
                            Cancelling releases {{ preview.nightsToRelease }} occupied night(s). It
                            keeps the booking history and original prices. No online refund is
                            issued; this stay is payable at the hotel. The server rechecks
                            eligibility when you submit.
                        </p>
                        <div class="guest-fields">
                            <label
                                >Cancellation reason<textarea
                                    v-model="reason"
                                    required
                                    maxlength="500"
                                    rows="3"
                                    placeholder="For example: guest requested cancellation"
                                />
                            </label>
                        </div>
                        <p class="checkout-note">
                            Keep the reason brief. Do not include sensitive personal information.
                        </p>
                        <label class="cancellation-ack"
                            ><input v-model="acknowledged" type="checkbox" required /> I have
                            checked this booking and want to cancel the entire stay.</label
                        >
                        <button
                            class="button button-cancel"
                            type="submit"
                            :disabled="!acknowledged || !reason.trim()"
                        >
                            {{ busy ? 'Cancelling…' : 'Confirm cancellation' }}
                        </button>
                    </fieldset>
                </form>
            </template>
            <p v-if="uncertain" role="status">
                Reload the booking to check its current status before another attempt. Requests are
                not automatically retried after a connection failure.
            </p>
            <button
                v-if="preview || uncertain"
                class="text-link"
                :disabled="busy || session.busy"
                @click="emit('reload')"
            >
                Reload booking
            </button>
        </template>
    </section>
</template>
