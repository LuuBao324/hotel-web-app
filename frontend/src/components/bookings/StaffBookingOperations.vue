<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, useId, watch } from 'vue';
import { useStaffSession } from '../../stores/staff-session';
import {
    bookingOperationsApi,
    type BookingAction,
    type BookingOperation,
    type RoomOption,
} from '../../services/booking-operations';
import { StaffBookingApiError, type StaffBookingDetail } from '../../services/staff-bookings';
import { partyLabel } from '../../utils/stay';

const props = defineProps<{
    booking: StaffBookingDetail;
    disabled?: boolean;
    roomPosition?: number;
    guestCount?: number | null;
    childCount?: number | null;
}>();
const emit = defineEmits<{
    busy: [value: boolean];
    reload: [];
    completed: [action: BookingAction];
}>();
const titleId = useId();
const session = useStaffSession();
const staffId = session.state.staff?.id;
const action = ref<BookingAction | null>(null);
const roomId = ref('');
const reason = ref('');
const acknowledged = ref(false);
const busy = ref(false);
const stale = ref(false);
const error = ref('');
const rooms = ref<RoomOption[]>([]);
const roomsLoaded = ref(false);
const loadingRooms = ref(false);
const nextCursor = ref<number | null>(null);
const pending = ref<BookingOperation | null>(null);
const available = computed(() => ['CONFIRMED', 'CHECKED_IN'].includes(props.booking.status));
const actions = computed(() => {
    const ids: BookingAction[] =
        props.booking.status === 'CHECKED_IN'
            ? ['CHECK_OUT', 'ASSIGN_ROOM']
            : [
                  'ASSIGN_ROOM',
                  'CHECK_IN',
                  ...(props.booking.assignedRoom ? ['UNASSIGN_ROOM' as const] : []),
                  ...(props.roomPosition ? [] : ['NO_SHOW' as const]),
              ];
    return ids.map((id) => ({
        id,
        ...presentation.value[id],
        blocked: id === 'CHECK_IN' && !props.booking.assignedRoom,
    }));
});
const moving = computed(() => props.booking.status === 'CHECKED_IN');
const presentation = computed<
    Record<
        BookingAction,
        { title: string; description: string; confirm: string; consequence: string }
    >
>(() => ({
    ASSIGN_ROOM: {
        title: props.booking.assignedRoom ? 'Change room' : 'Assign room',
        description: moving.value
            ? 'Choose a Ready room for the remaining nights.'
            : 'Choose a physical room for the remaining nights.',
        confirm: moving.value ? 'Confirm room move' : 'Confirm room assignment',
        consequence: moving.value
            ? 'The guest stays checked in and the vacated room gets a cleaning task.'
            : 'The selected room will be reserved for every remaining night. The accepted price stays unchanged.',
    },
    UNASSIGN_ROOM: {
        title: 'Remove assignment',
        description: 'Keep the reservation and choose a room later.',
        confirm: 'Remove room assignment',
        consequence:
            'The physical room will be released. This reservation keeps its room-type inventory.',
    },
    CHECK_IN: {
        title: 'Check in guest',
        description: 'Record the guest’s arrival at reception.',
        confirm: 'Confirm check-in',
        consequence:
            'Confirm the guest’s arrival and that the assigned room is ready. This records arrival for the selected room.',
    },
    CHECK_OUT: {
        title: 'Check out guest',
        description: 'Record departure and release the physical room.',
        confirm: 'Confirm check-out',
        consequence: props.roomPosition
            ? 'This room’s unused nights will be released. The booking closes when the last room checks out. The accepted charge stays unchanged.'
            : 'The stay will be closed and unused nights will be released. The accepted charge stays unchanged.',
    },
    NO_SHOW: {
        title: 'Mark as no-show',
        description: 'For a guest who did not arrive on the arrival day.',
        confirm: 'Confirm no-show',
        consequence:
            'After the arrival hotel day has ended, this closes the booking and releases its inventory. It cannot be checked in later or reopened.',
    },
}));
const selectedAction = computed(() => (action.value ? presentation.value[action.value] : null));
const selectedRoom = computed(() => rooms.value.find((room) => String(room.id) === roomId.value));
const actionHeading = ref<HTMLHeadingElement | null>(null);
const operationsHeading = ref<HTMLHeadingElement | null>(null);
const confirmationLabel = computed(() => {
    if (action.value === 'ASSIGN_ROOM')
        return selectedRoom.value
            ? `I confirm room ${selectedRoom.value.number} for the remaining nights.`
            : 'I reviewed this booking and confirm the room assignment.';
    if (action.value === 'CHECK_IN')
        return 'I confirm the guest’s arrival and that the assigned room is prepared.';
    if (action.value === 'CHECK_OUT')
        return 'I confirm departure. Unused nights will be released and the accepted charge will stay unchanged.';
    if (action.value === 'NO_SHOW')
        return 'I confirm that this guest did not arrive. This closes the reservation.';
    return 'I confirm removal of the physical-room assignment. The reservation will remain confirmed.';
});
const dangerous = computed(() => action.value === 'NO_SHOW' || action.value === 'UNASSIGN_ROOM');
const submitLabel = computed(() =>
    action.value === 'ASSIGN_ROOM' && selectedRoom.value
        ? `${props.booking.assignedRoom ? 'Move to' : 'Assign'} room ${selectedRoom.value.number}`
        : (selectedAction.value?.confirm ?? 'Confirm'),
);
const ready = computed(
    () =>
        acknowledged.value &&
        reason.value.trim().length > 0 &&
        reason.value.trim().length <= 300 &&
        (action.value !== 'ASSIGN_ROOM' || !!selectedRoom.value),
);
function hotelTime(value: string) {
    return new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh' });
}
async function chooseAction(id: BookingAction) {
    if (busy.value || props.disabled || pending.value || stale.value) return;
    action.value = id;
    error.value = '';
    roomId.value = '';
    reason.value = '';
    acknowledged.value = false;
    await nextTick();
    actionHeading.value?.focus();
    if (id === 'ASSIGN_ROOM') await loadRooms();
}
async function cancelSelection() {
    if (busy.value || props.disabled || pending.value) return;
    action.value = null;
    error.value = '';
    await nextTick();
    operationsHeading.value?.focus();
}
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
    loadingRooms.value = true;
    error.value = '';
    if (!more) {
        rooms.value = [];
        roomsLoaded.value = false;
        roomId.value = '';
    }
    try {
        const page = await session.authorized((token) =>
            bookingOperationsApi.rooms(
                token,
                props.booking.id,
                more ? (nextCursor.value ?? undefined) : undefined,
                props.roomPosition,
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
        roomsLoaded.value = true;
    } catch (failure) {
        if (current())
            error.value =
                failure instanceof Error ? failure.message : 'Room options could not be loaded.';
    } finally {
        if (alive) {
            busy.value = false;
            loadingRooms.value = false;
        }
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
        if (!action.value) return;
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
            ...(props.roomPosition ? { roomPosition: props.roomPosition } : {}),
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
            emit('completed', request.action);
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
    <section class="stay-operations" :aria-labelledby="titleId">
        <header class="workflow-heading">
            <div>
                <p class="eyebrow">AT THE FRONT DESK</p>
                <h3 :id="titleId" ref="operationsHeading" tabindex="-1">
                    {{
                        roomPosition
                            ? `Room ${roomPosition} · ${booking.roomNameSnapshot}`
                            : 'Manage this stay'
                    }}
                </h3>
                <p v-if="guestCount">
                    {{ partyLabel(guestCount, childCount ?? undefined) }}
                </p>
            </div>
            <button
                class="text-link"
                :disabled="busy || disabled || session.busy"
                @click="emit('reload')"
            >
                Refresh details
            </button>
        </header>
        <div class="assigned-room-card">
            <span class="assigned-room-number">{{ booking.assignedRoom?.number ?? '—' }}</span>
            <div>
                <span class="eyebrow">{{
                    booking.assignedRoom ? 'ASSIGNED ROOM' : 'ROOM NOT ASSIGNED'
                }}</span>
                <p>
                    {{
                        booking.assignedRoom
                            ? `${booking.roomNameSnapshot} · Floor ${booking.assignedRoom.floor}`
                            : 'Choose a physical room before checking the guest in.'
                    }}
                </p>
            </div>
        </div>
        <dl
            v-if="booking.checkedInAt || booking.checkedOutAt || booking.noShowAt"
            class="stay-milestones"
        >
            <div v-if="booking.checkedInAt">
                <dt>Checked in</dt>
                <dd>{{ hotelTime(booking.checkedInAt) }}</dd>
            </div>
            <div v-if="booking.checkedOutAt">
                <dt>Checked out</dt>
                <dd>{{ hotelTime(booking.checkedOutAt) }}</dd>
            </div>
            <div v-if="booking.noShowAt">
                <dt>No-show recorded</dt>
                <dd>{{ hotelTime(booking.noShowAt) }}</dd>
            </div>
        </dl>
        <p v-if="!available" class="operation-terminal">
            This stay is
            {{
                booking.status === 'CANCELLED'
                    ? 'cancelled'
                    : booking.status === 'NO_SHOW'
                      ? 'recorded as a no-show'
                      : 'completed'
            }}. Review its accepted agreement and activity in History.
        </p>
        <template v-else>
            <div v-if="!action" class="stay-action-grid" aria-label="Available stay actions">
                <button
                    v-for="item in actions"
                    :key="item.id"
                    class="stay-action-card"
                    :class="{
                        'is-caution': item.id === 'NO_SHOW' || item.id === 'UNASSIGN_ROOM',
                        'is-primary': item.id === 'CHECK_IN' || item.id === 'CHECK_OUT',
                    }"
                    :disabled="busy || disabled || session.busy || stale || item.blocked"
                    @click="chooseAction(item.id)"
                >
                    <span class="stay-action-title"
                        >{{ item.title }}<span aria-hidden="true">→</span></span
                    ><span class="stay-action-description">{{
                        item.blocked ? 'Assign a physical room first.' : item.description
                    }}</span>
                </button>
            </div>
            <div
                v-if="action && selectedAction"
                class="stay-action-editor"
                :class="{ 'is-caution': dangerous }"
            >
                <header class="stay-action-editor-heading">
                    <div>
                        <span class="eyebrow">{{
                            pending ? 'AWAITING CONFIRMATION' : 'REVIEW BEFORE CONFIRMING'
                        }}</span>
                        <h4 ref="actionHeading" tabindex="-1">{{ selectedAction.title }}</h4>
                    </div>
                    <button
                        class="text-link"
                        :disabled="busy || disabled || !!pending"
                        @click="cancelSelection"
                    >
                        Back to actions
                    </button>
                </header>
                <p class="operation-consequence">{{ selectedAction.consequence }}</p>
                <p v-if="error" class="form-error" role="alert">{{ error }}</p>
                <p v-if="stale" class="operation-help">
                    This booking needs to be refreshed before another action.
                </p>
                <form v-if="!pending" @submit.prevent="submit">
                    <fieldset :disabled="busy || disabled || session.busy || stale">
                        <legend class="visually-hidden">
                            Review and confirm {{ selectedAction.title }}
                        </legend>
                        <template v-if="action === 'ASSIGN_ROOM'">
                            <div class="operation-room-heading">
                                <h5>Choose a room</h5>
                                <button type="button" class="text-link" @click="loadRooms()">
                                    Refresh rooms
                                </button>
                            </div>
                            <p v-if="loadingRooms" class="operation-help" role="status">
                                Finding rooms for the remaining nights…
                            </p>
                            <div
                                v-else-if="roomsLoaded && !rooms.length"
                                class="operation-empty"
                                role="status"
                            >
                                <strong>{{
                                    moving
                                        ? 'No Ready rooms available for this move.'
                                        : 'No eligible rooms found.'
                                }}</strong>
                                <p>
                                    Rooms must be active, match the booked type and be available for
                                    every remaining night. Check the physical-room directory or
                                    refresh after an allocation changes.
                                </p>
                            </div>
                            <div
                                v-else
                                class="operation-room-grid"
                                aria-label="Eligible physical rooms"
                            >
                                <label
                                    v-for="room in rooms"
                                    :key="room.id"
                                    class="operation-room-choice"
                                    :class="{ 'is-selected': roomId === String(room.id) }"
                                    ><input
                                        v-model="roomId"
                                        type="radio"
                                        name="assigned-room"
                                        :value="String(room.id)"
                                        required
                                    /><span
                                        ><strong>{{ room.number }}</strong
                                        ><small>Floor {{ room.floor }}</small></span
                                    ><span
                                        v-if="booking.assignedRoom?.id === room.id"
                                        class="operation-current-room"
                                        >Current</span
                                    ></label
                                >
                            </div>
                            <button
                                v-if="nextCursor"
                                type="button"
                                class="text-link operation-more"
                                @click="loadRooms(true)"
                            >
                                Show more rooms
                            </button>
                        </template>
                        <div class="guest-fields operation-note-field">
                            <label
                                ><span class="operation-field-label"
                                    >Reception note
                                    <span class="field-optional"
                                        >Required · up to 300 characters</span
                                    ></span
                                ><textarea
                                    v-model="reason"
                                    required
                                    maxlength="300"
                                    rows="3"
                                    placeholder="Record what was reviewed with the guest."
                                ></textarea></label
                            ><span class="operation-character-count">{{ reason.length }}/300</span>
                        </div>
                        <label class="operation-ack"
                            ><input v-model="acknowledged" type="checkbox" required /><span>{{
                                confirmationLabel
                            }}</span></label
                        >
                        <div class="operation-form-footer">
                            <button
                                class="button"
                                :class="dangerous ? 'button-cancel' : 'button-dark'"
                                type="submit"
                                :disabled="!ready"
                            >
                                {{
                                    busy && !loadingRooms ? 'Saving…' : submitLabel
                                }}</button><button
                                type="button"
                                class="text-link"
                                @click="cancelSelection"
                            >
                                Cancel
                            </button>
                        </div>
                    </fieldset>
                </form>
                <div v-else class="operation-pending" role="status">
                    <strong>The result has not been confirmed.</strong>
                    <p>
                        Retry sends this exact operation again. It will not create a second action.
                        You can also refresh the booking to check its current state.
                    </p>
                    <button
                        class="button button-dark"
                        :disabled="busy || disabled || session.busy"
                        @click="submit"
                    >
                        {{ busy ? 'Checking…' : 'Retry this operation' }}</button><button
                        class="text-link"
                        :disabled="busy || disabled || session.busy"
                        @click="emit('reload')"
                    >
                        Check booking status
                    </button>
                </div>
            </div>
        </template>
        <p class="operation-time-note">
            All stay dates and times use Ho Chi Minh City time. Stay actions do not record a payment
            or refund.
        </p>
    </section>
</template>
