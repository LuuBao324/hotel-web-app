<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useStaffSession } from '../../stores/staff-session';
import {
    bookingOperationsApi,
    type BookingAction,
    type BookingOperation,
    type RoomOption,
} from '../../services/booking-operations';
import { StaffBookingApiError, type StaffBookingDetail } from '../../services/staff-bookings';

const props = defineProps<{ booking: StaffBookingDetail; disabled?: boolean }>();
const emit = defineEmits<{ busy: [value: boolean]; reload: []; completed: [] }>();
const session = useStaffSession();
const staffId = session.state.staff?.id;
const action = ref<BookingAction>('ASSIGN_ROOM');
const roomId = ref('');
const reason = ref('');
const acknowledged = ref(false);
const busy = ref(false);
const stale = ref(false);
const error = ref('');
const rooms = ref<RoomOption[]>([]);
const nextCursor = ref<number | null>(null);
const pending = ref<BookingOperation | null>(null);
const available = computed(() => ['CONFIRMED', 'CHECKED_IN'].includes(props.booking.status));
let alive = true;
function current() {
    return alive && session.authenticated && session.state.staff?.id === staffId;
}
watch(busy, (value) => emit('busy', value), { flush: 'sync' });
watch(action, () => {
    acknowledged.value = false;
});
onScopeDispose(() => {
    alive = false;
    emit('busy', false);
});
async function loadRooms(more = false) {
    if (busy.value || props.disabled || pending.value || !current()) return;
    busy.value = true;
    error.value = '';
    try {
        const page = await session.authorized((token) =>
            bookingOperationsApi.rooms(
                token,
                props.booking.id,
                more ? (nextCursor.value ?? undefined) : undefined,
            ),
        );
        if (!current()) return;
        rooms.value = more
            ? [
                  ...rooms.value,
                  ...page.data.filter((room) => !rooms.value.some((old) => old.id === room.id)),
              ]
            : page.data;
        nextCursor.value = page.nextCursor;
    } catch (failure) {
        if (current())
            error.value =
                failure instanceof Error ? failure.message : 'Room options could not be loaded.';
    } finally {
        if (alive) busy.value = false;
    }
}
async function submit() {
    if (
        busy.value ||
        props.disabled ||
        stale.value ||
        !current() ||
        session.busy ||
        !available.value
    )
        return;
    if (!pending.value) {
        const text = reason.value.trim();
        if (
            !acknowledged.value ||
            !text ||
            text.length > 300 ||
            (action.value === 'ASSIGN_ROOM' &&
                !rooms.value.some((room) => String(room.id) === roomId.value))
        ) {
            error.value = 'Choose a room if needed, enter a reason and confirm the action.';
            return;
        }
        pending.value = {
            operationId: crypto.randomUUID(),
            expectedVersion: props.booking.version,
            action: action.value,
            reason: text,
            ...(action.value === 'ASSIGN_ROOM' ? { physicalRoomId: Number(roomId.value) } : {}),
        };
    }
    const request = pending.value;
    busy.value = true;
    error.value = '';
    try {
        await session.authorized((token) =>
            bookingOperationsApi.apply(token, props.booking.id, request),
        );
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
                    : 'The operation result is unknown. Reload the booking.';
            if (failure instanceof StaffBookingApiError && failure.code !== 'RESULT_UNKNOWN') {
                pending.value = null;
                stale.value = true;
            }
        }
    } finally {
        if (alive) busy.value = false;
    }
}
</script>

<template>
    <section class="booking-cancellation" aria-labelledby="stay-operations-title">
        <h3 id="stay-operations-title">Stay operations</h3>
        <p>
            Assigned room:
            <strong>{{
                booking.assignedRoom
                    ? `${booking.assignedRoom.number} · floor ${booking.assignedRoom.floor}`
                    : 'Not assigned'
            }}</strong>
        </p>
        <p v-if="booking.checkedInAt">
            Checked in:
            {{
                new Date(booking.checkedInAt).toLocaleString('en-GB', {
                    timeZone: 'Asia/Ho_Chi_Minh',
                })
            }}
        </p>
        <p v-if="booking.checkedOutAt">
            Checked out:
            {{
                new Date(booking.checkedOutAt).toLocaleString('en-GB', {
                    timeZone: 'Asia/Ho_Chi_Minh',
                })
            }}
        </p>
        <p v-if="booking.noShowAt">
            No-show recorded:
            {{
                new Date(booking.noShowAt).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh' })
            }}
        </p>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <form v-if="available" @submit.prevent="submit">
            <fieldset :disabled="busy || disabled || session.busy || stale || !!pending">
                <div class="guest-fields">
                    <label
                        >Action<select v-model="action">
                            <option value="ASSIGN_ROOM">
                                {{
                                    booking.status === 'CHECKED_IN'
                                        ? 'Move to another room'
                                        : 'Assign a room'
                                }}
                            </option>
                            <option v-if="booking.status === 'CONFIRMED'" value="UNASSIGN_ROOM">
                                Remove room assignment
                            </option>
                            <option v-if="booking.status === 'CONFIRMED'" value="CHECK_IN">
                                Check in
                            </option>
                            <option v-if="booking.status === 'CHECKED_IN'" value="CHECK_OUT">
                                Check out
                            </option>
                            <option v-if="booking.status === 'CONFIRMED'" value="NO_SHOW">
                                Mark no-show
                            </option>
                        </select></label
                    >
                    <template v-if="action === 'ASSIGN_ROOM'"
                        ><button class="text-link" type="button" @click="loadRooms()">
                            Load / refresh eligible rooms</button
                        ><label
                            >Physical room<select v-model="roomId" required>
                                <option disabled value="">Choose a room</option>
                                <option
                                    v-for="room in rooms"
                                    :key="room.id"
                                    :value="String(room.id)"
                                >
                                    {{ room.number }} · floor {{ room.floor }}
                                </option>
                            </select></label
                        ><button
                            v-if="nextCursor"
                            type="button"
                            class="text-link"
                            @click="loadRooms(true)"
                        >
                            Load more rooms
                        </button></template
                    >
                    <label
                        >Reason / staff note<textarea
                            v-model="reason"
                            required
                            maxlength="300"
                            rows="3"
                        ></textarea>
                    </label>
                    <label class="cancellation-ack"
                        ><input v-model="acknowledged" type="checkbox" required /> I reviewed this
                        booking and confirm the selected action.</label
                    >
                </div>
                <p class="checkout-note">
                    Hotel dates use Ho Chi Minh City time. Check-in requires an assigned room.
                    Checkout releases unused nights, including early departure; the accepted charge
                    stays unchanged and no refund is issued. Mark no-show after the arrival day
                    ends; it releases reserved inventory. No payment is recorded by these actions.
                </p>
                <button class="button button-dark" type="submit">Apply action</button>
            </fieldset>
        </form>
        <p v-else>
            This booking has reached a terminal state. Its history and accepted prices are retained.
        </p>
        <button
            v-if="pending"
            class="button button-dark"
            :disabled="busy || session.busy"
            @click="submit"
        >
            {{ busy ? 'Checking…' : 'Retry the same operation' }}
        </button>
        <button class="text-link" :disabled="busy || session.busy" @click="emit('reload')">
            Reload booking details
        </button>
    </section>
</template>
