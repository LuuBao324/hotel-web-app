<script setup lang="ts">
import DatePicker from '../../components/ui/DatePicker.vue';
import StaffIcon from '../../components/ui/StaffIcon.vue';
import { computed, nextTick, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import StaffBookingCancellation from '../../components/bookings/StaffBookingCancellation.vue';
import StaffBookingOperations from '../../components/bookings/StaffBookingOperations.vue';
import StaffBookingChange from '../../components/bookings/StaffBookingChange.vue';
import StaffBookingPayments from '../../components/bookings/StaffBookingPayments.vue';
import StaffBookingServices from '../../components/bookings/StaffBookingServices.vue';
import StaffBookingCreate from '../../components/bookings/StaffBookingCreate.vue';
import { bookingStatusLabel, isBookingStatus } from '../../services/booking-status';
import { useStaffSession } from '../../stores/staff-session';
import {
    staffBookingsApi,
    StaffBookingApiError,
    type BookingFilters,
    type StaffBooking,
    type StaffBookingDetail,
    type CancellationReceipt,
    type BookingEvent,
} from '../../services/staff-bookings';
import type { BookingAction } from '../../services/booking-operations';
import { formatDate, formatVnd, partyLabel } from '../../utils/stay';
import { collectReservationExport, reservationCsv } from '../../utils/reservation-export';

const session = useStaffSession();
const router = useRouter();
const route = useRoute();
const staffId = session.state.staff?.id;
const permitted = computed(
    () =>
        session.authenticated &&
        session.state.staff?.id === staffId &&
        ['ADMIN', 'RECEPTIONIST'].includes(session.state.staff?.role ?? ''),
);
const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
}).format(new Date());
const weekEnd = new Date(`${today}T00:00:00Z`);
weekEnd.setUTCDate(weekEnd.getUTCDate() + 7);
const form = reactive({
    arrivalFrom: typeof route.query.arrivalFrom === 'string' ? route.query.arrivalFrom : today,
    arrivalTo:
        typeof route.query.arrivalTo === 'string'
            ? route.query.arrivalTo
            : weekEnd.toISOString().slice(0, 10),
    status:
        route.query.needsRoom === 'true'
            ? 'NEEDS_ROOM'
            : isBookingStatus(route.query.status)
              ? route.query.status
              : '',
    reference: typeof route.query.reference === 'string' ? route.query.reference : '',
});
const applied = ref<BookingFilters | null>(null);
const bookings = ref<StaffBooking[]>([]);
const selected = ref<StaffBookingDetail | null>(null);
const activeRoom = ref<number | null>(null);
const creating = ref(false);
const createTrigger = ref<HTMLButtonElement | null>(null);
const detailTab = ref<'overview' | 'operations' | 'services' | 'payments' | 'history'>('overview');
const detailTabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'operations', label: 'Operations' },
    { id: 'services', label: 'Services' },
    { id: 'payments', label: 'Payments' },
    { id: 'history', label: 'History' },
] as const;
function eventTitle(type: BookingEvent['eventType']): string {
    const labels: Record<BookingEvent['eventType'], string> = {
        CREATED: 'Reservation confirmed',
        CANCELLED: 'Reservation cancelled',
        ROOM_ASSIGNED: 'Room assigned',
        ROOM_UNASSIGNED: 'Room assignment removed',
        CHECKED_IN: 'Guest checked in',
        CHECKED_OUT: 'Guest checked out',
        NO_SHOW: 'Guest marked as no-show',
        STAY_CHANGED: 'Stay dates changed',
        OWNER_LINKED: 'Guest account linked',
        BOOKING_ROOM_UPDATED: 'Room operation',
    };
    return labels[type];
}
function afterOperation(action: BookingAction) {
    if (!selected.value || !permitted.value) return;
    const messages: Record<BookingAction, string> = {
        ASSIGN_ROOM: 'Physical room assignment saved.',
        UNASSIGN_ROOM: 'Room assignment removed. The reservation remains confirmed.',
        CHECK_IN: 'Guest checked in successfully.',
        CHECK_OUT: 'Guest checked out. The physical room and unused nights have been released.',
        NO_SHOW: 'No-show recorded. Reserved inventory has been released.',
    };
    cancellationSuccess.value = messages[action];
    cancelling.value = false;
    void open(selected.value.id);
}
function afterDateChange() {
    if (!selected.value || !permitted.value) return;
    cancellationSuccess.value =
        selected.value.status === 'CHECKED_IN'
            ? 'Stay extended. The current physical rooms are still assigned.'
            : 'Stay dates updated. Assign a physical room for the new dates.';
    cancelling.value = false;
    void open(selected.value.id);
}
async function refreshSelectedBooking() {
    const id = selected.value?.id;
    if (!id || !permitted.value) return;
    try {
        const detail = await session.authorized((token) => staffBookingsApi.detail(token, id));
        if (alive && permitted.value && selected.value?.id === id) selected.value = detail;
    } catch (failure) {
        if (alive && permitted.value) await failed(failure);
    }
}
const nextCursor = ref<string | null>(null);
const busy = ref(false);
const exporting = ref(false);
const exportMessage = ref('');
const exportError = ref('');
const cancelling = ref(false);
const cancellationSuccess = ref('');
const loaded = ref(false);
const error = ref('');
const detailHeading = ref<HTMLHeadingElement | null>(null);
const listHeading = ref<HTMLHeadingElement | null>(null);
let detailTrigger: HTMLElement | null = null;
async function showBooking(id: string, event: MouseEvent): Promise<void> {
    if (event.currentTarget instanceof HTMLElement) detailTrigger = event.currentTarget;
    await open(id);
}
async function closeDetail(): Promise<void> {
    selected.value = null;
    await nextTick();
    if (detailTrigger?.isConnected && !detailTrigger.hasAttribute('disabled'))
        detailTrigger.focus();
    else listHeading.value?.focus();
}
const errorBanner = ref<HTMLDivElement | null>(null);
let alive = true;
onScopeDispose(() => {
    alive = false;
});
watch(
    () => [session.authenticated, session.state.staff?.id, session.state.staff?.role],
    () => {
        if (!permitted.value) {
            bookings.value = [];
            selected.value = null;
            applied.value = null;
            nextCursor.value = null;
            void router.replace({ name: session.authenticated ? 'staff-home' : 'staff-login' });
        }
    },
);
async function failed(value: unknown): Promise<void> {
    error.value = value instanceof Error ? value.message : 'Bookings could not be loaded.';
    if (value instanceof StaffBookingApiError && value.status === 403) {
        bookings.value = [];
        selected.value = null;
        void router.replace({ name: 'staff-home' });
    }
    await nextTick();
    errorBanner.value?.focus();
}
async function load(more = false): Promise<void> {
    if (busy.value || cancelling.value || session.busy || !permitted.value) return;
    cancellationSuccess.value = '';
    const filters: BookingFilters =
        more && applied.value
            ? { ...applied.value }
            : {
                  arrivalFrom: form.arrivalFrom,
                  arrivalTo: form.arrivalTo,
                  ...(isBookingStatus(form.status) ? { status: form.status } : {}),
                  ...(form.status === 'NEEDS_ROOM' ? { needsRoom: true } : {}),
                  ...(form.reference.trim()
                      ? { reference: form.reference.trim().toUpperCase() }
                      : {}),
              };
    if (more && !nextCursor.value) return;
    busy.value = true;
    error.value = '';
    selected.value = null;
    if (!more) {
        exportMessage.value = '';
        exportError.value = '';
        bookings.value = [];
        nextCursor.value = null;
        loaded.value = false;
        applied.value = null;
    }
    try {
        const page = await session.authorized((token) =>
            staffBookingsApi.list(
                token,
                filters,
                more ? (nextCursor.value ?? undefined) : undefined,
            ),
        );
        if (!alive || !permitted.value) return;
        bookings.value = more
            ? [
                  ...bookings.value,
                  ...page.data.filter(
                      (row) => !bookings.value.some((existing) => existing.id === row.id),
                  ),
              ]
            : page.data;
        nextCursor.value = page.pagination.nextCursor;
        applied.value = filters;
        loaded.value = true;
    } catch (value) {
        if (alive && permitted.value) await failed(value);
    } finally {
        if (alive) busy.value = false;
    }
}
async function exportReservations(): Promise<void> {
    if (
        exporting.value ||
        busy.value ||
        !applied.value ||
        !bookings.value.length ||
        !permitted.value
    )
        return;
    const filters = { ...applied.value };
    const canContinue = () => alive && permitted.value;
    exporting.value = true;
    exportMessage.value = '';
    exportError.value = '';
    try {
        const rows = await collectReservationExport(
            (cursor) =>
                session.authorized((token) => staffBookingsApi.list(token, filters, cursor)),
            canContinue,
        );
        if (!rows || !canContinue()) return;
        if (!rows.length) {
            exportMessage.value = 'No reservations match the applied filters now.';
            return;
        }
        const file = new Blob(['\uFEFF', reservationCsv(rows)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(file);
        const download = document.createElement('a');
        download.href = url;
        download.download = `reservations-${filters.arrivalFrom}-to-${filters.arrivalTo}.csv`;
        download.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        exportMessage.value = `${rows.length} ${rows.length === 1 ? 'reservation' : 'reservations'} exported.`;
    } catch (failure) {
        if (canContinue())
            exportError.value =
                failure instanceof Error ? failure.message : 'Export failed. Please try again.';
    } finally {
        if (alive) exporting.value = false;
    }
}
async function open(id: string): Promise<void> {
    if (busy.value || cancelling.value || session.busy || !permitted.value) return;
    busy.value = true;
    error.value = '';
    if (selected.value?.id !== id) {
        detailTab.value = 'overview';
        activeRoom.value = null;
        cancellationSuccess.value = '';
    }
    selected.value = null;
    try {
        const detail = await session.authorized((token) => staffBookingsApi.detail(token, id));
        if (!alive || !permitted.value) return;
        selected.value = detail;
        const updated = bookings.value.map((booking) =>
            booking.id === detail.id
                ? {
                      ...booking,
                      status: detail.status,
                      checkIn: detail.checkIn,
                      checkOut: detail.checkOut,
                      totalVnd: detail.totalVnd,
                      roomNameSnapshot: detail.roomNameSnapshot,
                      guestName: detail.guestName,
                      guests: detail.guests,
                  }
                : booking,
        );
        const filters = applied.value;
        const needsRoom =
            (detail.status === 'CONFIRMED' || detail.status === 'CHECKED_IN') &&
            detail.rooms?.some((room) => room.status === 'CONFIRMED' && !room.assignedRoom);
        bookings.value = updated
            .filter(
                (booking) =>
                    !filters ||
                    (booking.checkIn >= filters.arrivalFrom &&
                        booking.checkIn < filters.arrivalTo &&
                        (!filters.status || booking.status === filters.status) &&
                        (!filters.needsRoom || booking.id !== detail.id || needsRoom)),
            )
            .sort(
                (left, right) =>
                    left.checkIn.localeCompare(right.checkIn) || left.id.localeCompare(right.id),
            );
        await nextTick();
        detailHeading.value?.focus();
    } catch (value) {
        if (alive && permitted.value) await failed(value);
    } finally {
        if (alive) busy.value = false;
    }
}

async function afterCreate(id: string, reference: string): Promise<void> {
    creating.value = false;
    await load();
    await open(id);
    if (alive && permitted.value) cancellationSuccess.value = `Reservation ${reference} confirmed.`;
}

async function closeCreate(): Promise<void> {
    creating.value = false;
    await nextTick();
    createTrigger.value?.focus();
}
function amount(value: string): string {
    return new Intl.NumberFormat('en-US').format(BigInt(value));
}
function afterCancellation(receipt: CancellationReceipt): void {
    if (!permitted.value) return;
    cancellationSuccess.value = `Booking ${receipt.reference} is cancelled. Its nightly allocations have been released.`;
    cancelling.value = false;
    bookings.value =
        applied.value?.status === 'CONFIRMED'
            ? bookings.value.filter((booking) => booking.id !== receipt.bookingId)
            : bookings.value.map((booking) =>
                  booking.id === receipt.bookingId ? { ...booking, status: 'CANCELLED' } : booking,
              );
    void open(receipt.bookingId);
}
function hotelTime(value: string): string {
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'medium',
        timeStyle: 'short',
    }).format(new Date(value));
}
void load().then(async () => {
    if (route.query.section !== 'services' || !form.reference) return;
    const booking = bookings.value.find((entry) => entry.reference === form.reference);
    if (booking) {
        await open(booking.id);
        if (selected.value?.id === booking.id) detailTab.value = 'services';
    }
});
</script>

<template>
    <StaffShell>
        <main id="main-content" class="page-width staff-bookings">
            <RouterLink class="text-link" :to="{ name: 'staff-home' }">← Workspace</RouterLink>
            <header class="reservations-heading">
                <h1>Reservations</h1>
                <button
                    v-if="permitted"
                    ref="createTrigger"
                    class="button button-dark"
                    type="button"
                    :disabled="busy || cancelling || session.busy"
                    @click="creating = true"
                >
                    <StaffIcon name="add" /> New reservation
                </button>
            </header>
            <StaffBookingCreate
                v-if="creating && permitted"
                :today="today"
                @created="afterCreate"
                @close="closeCreate"
            />
            <div v-if="error" ref="errorBanner" class="form-error" role="alert" tabindex="-1">
                {{ error }}
            </div>
            <p v-if="cancellationSuccess && permitted" class="staff-success" role="status">
                {{ cancellationSuccess }}
            </p>
            <template v-if="permitted && !session.busy">
                <form class="reservations-filter" @submit.prevent="load(false)">
                    <fieldset :disabled="busy || cancelling">
                        <div class="reservation-filter-fields">
                            <label>
                                Booking reference
                                <input v-model="form.reference" maxlength="26" placeholder="H-…" />
                            </label>
                            <DatePicker
                                class="staff-date-range"
                                v-model:start="form.arrivalFrom"
                                v-model:end="form.arrivalTo"
                                label="Arrivals"
                                start-label="Arrival from"
                                end-label="Before (excluded)"
                                :max-days="93"
                            />
                            <label
                                >Filter<select v-model="form.status">
                                    <option value="">All statuses</option>
                                    <option value="NEEDS_ROOM">Needs a room assignment</option>
                                    <option value="CONFIRMED">Confirmed</option>
                                    <option value="CANCELLED">Cancelled</option>
                                    <option value="CHECKED_IN">Checked in</option>
                                    <option value="CHECKED_OUT">Checked out</option>
                                    <option value="NO_SHOW">No-show</option>
                                    <option value="PENDING_PAYMENT">Awaiting payment</option>
                                </select></label
                            >
                            <button class="button button-outline" type="submit">
                                <StaffIcon name="search" />
                                {{ busy ? 'Searching…' : 'Search' }}
                            </button>
                        </div>
                        <p class="checkout-note">
                            Reference search uses the selected arrival range.
                        </p>
                    </fieldset>
                </form>
                <p v-if="applied" class="checkout-note">
                    Showing arrivals from {{ applied.arrivalFrom }} to before
                    {{ applied.arrivalTo }} ·
                    {{
                        applied.needsRoom
                            ? 'Needs a room assignment'
                            : isBookingStatus(applied.status)
                              ? bookingStatusLabel(applied.status)
                              : 'All statuses'
                    }}{{ applied.reference ? ` · ${applied.reference}` : '' }}
                </p>
                <div class="staff-bookings-layout">
                    <section aria-label="Bookings" class="booking-list" :aria-busy="busy">
                        <header class="booking-list-heading">
                            <h2 ref="listHeading" tabindex="-1">Booking results</h2>
                            <span v-if="loaded"
                                >{{ bookings.length }} loaded{{
                                    nextCursor ? ' · more available' : ''
                                }}</span
                            >
                        </header>
                        <div v-if="loaded && bookings.length" class="reservation-export">
                            <button
                                type="button"
                                class="button button-outline"
                                :disabled="busy || exporting"
                                @click="exportReservations"
                            >
                                {{ exporting ? 'Preparing CSV…' : 'Export filtered CSV' }}
                            </button>
                            <p v-if="exportMessage" role="status">{{ exportMessage }}</p>
                            <p v-if="exportError" role="alert">{{ exportError }}</p>
                        </div>
                        <p v-if="busy" role="status">Loading booking information…</p>
                        <p
                            v-else-if="loaded && !bookings.length"
                            class="staff-session-card"
                            role="status"
                        >
                            No bookings match these filters.
                        </p>
                        <button
                            v-for="booking in bookings"
                            :key="booking.id"
                            type="button"
                            class="reservation-row"
                            :class="{ 'is-selected': selected?.id === booking.id }"
                            :disabled="busy || cancelling"
                            :aria-current="selected?.id === booking.id ? 'true' : undefined"
                            @click="showBooking(booking.id, $event)"
                        >
                            <span class="reservation-identity">
                                <strong>{{ booking.guestName }}</strong>
                                <small>{{ booking.reference }}</small>
                            </span>
                            <span class="reservation-stay">
                                <span
                                    >{{ formatDate(booking.checkIn) }} →
                                    {{ formatDate(booking.checkOut) }}</span
                                >
                                <small
                                    >{{ booking.roomNameSnapshot }} ·
                                    {{ booking.guests }} guest(s)</small
                                >
                            </span>
                            <span
                                class="booking-state"
                                :class="`booking-state-${booking.status.toLowerCase()}`"
                            >
                                {{ bookingStatusLabel(booking.status) }}
                            </span>
                            <span class="reservation-total"
                                >{{ amount(booking.totalVnd) }} VND <StaffIcon name="next"
                            /></span>
                        </button>
                        <button
                            v-if="nextCursor"
                            class="button button-dark catalogue-more"
                            :disabled="busy || cancelling"
                            @click="load(true)"
                        >
                            Load more bookings <StaffIcon name="more" />
                        </button>
                    </section>
                    <section
                        v-if="selected"
                        class="staff-session-card booking-detail"
                        aria-labelledby="booking-detail-title"
                    >
                        <header class="booking-detail-header">
                            <div>
                                <button
                                    class="text-link booking-detail-back"
                                    :disabled="busy || cancelling"
                                    @click="closeDetail"
                                >
                                    ← Back to results
                                </button>
                                <p class="eyebrow">RESERVATION DETAILS</p>
                                <h2 id="booking-detail-title" ref="detailHeading" tabindex="-1">
                                    {{ selected.guestName }}
                                </h2>
                                <p class="booking-detail-reference">{{ selected.reference }}</p>
                            </div>
                            <button
                                class="booking-detail-close"
                                :disabled="busy || cancelling"
                                aria-label="Close booking details"
                                @click="closeDetail"
                            >
                                <StaffIcon name="close" />
                            </button>
                        </header>
                        <div class="booking-detail-summary">
                            <span
                                class="booking-state"
                                :class="`booking-state-${selected.status.toLowerCase()}`"
                                >{{ bookingStatusLabel(selected.status) }}</span><span>{{
                                selected.roomNameSnapshot
                            }}</span
                            ><span>{{ selected.guests }} guest(s)</span>
                        </div>
                        <nav class="booking-detail-tabs" aria-label="Booking detail sections">
                            <button
                                v-for="tab in detailTabs"
                                :key="tab.id"
                                :aria-pressed="detailTab === tab.id"
                                :class="{ 'is-active': detailTab === tab.id }"
                                :disabled="busy || cancelling"
                                @click="detailTab = tab.id"
                            >
                                {{ tab.label }}
                            </button>
                        </nav>
                        <div v-show="detailTab === 'overview'" class="booking-detail-panel">
                            <div class="booking-stay-summary">
                                <div>
                                    <span class="eyebrow">ARRIVAL</span
                                    ><strong>{{ selected.checkIn }}</strong>
                                </div>
                                <span aria-hidden="true">→</span>
                                <div>
                                    <span class="eyebrow">DEPARTURE</span
                                    ><strong>{{ selected.checkOut }}</strong>
                                </div>
                            </div>
                            <dl class="booking-contact-facts">
                                <div>
                                    <dt>Email address</dt>
                                    <dd>{{ selected.guestEmail }}</dd>
                                </div>
                                <div>
                                    <dt>Phone number</dt>
                                    <dd>{{ selected.guestPhone }}</dd>
                                </div>
                                <div v-if="selected.rooms">
                                    <dt>Physical rooms</dt>
                                    <dd>
                                        {{
                                            selected.rooms.filter((room) => room.assignedRoom)
                                                .length
                                        }}
                                        of {{ selected.rooms.length }} assigned
                                    </dd>
                                </div>
                                <div v-else>
                                    <dt>Physical room</dt>
                                    <dd>
                                        {{
                                            selected.assignedRoom
                                                ? `${selected.assignedRoom.number} · Floor ${selected.assignedRoom.floor}`
                                                : 'Not assigned'
                                        }}
                                    </dd>
                                </div>
                                <div>
                                    <dt>Reservation created</dt>
                                    <dd>{{ hotelTime(selected.createdAt) }}</dd>
                                </div>
                            </dl>
                            <div class="booking-total-card">
                                <div>
                                    <span class="eyebrow">ACCEPTED TOTAL</span
                                    ><strong
                                        >{{ amount(selected.totalVnd) }} <small>VND</small></strong
                                    >
                                </div>
                                <span v-if="selected.status === 'PENDING_PAYMENT'"
                                    >Awaiting online payment</span
                                >
                            </div>
                            <h3>Nightly breakdown</h3>
                            <ul class="booking-night-list">
                                <li v-for="night in selected.nights" :key="night.date">
                                    <span
                                        >{{ night.date
                                        }}<small
                                            v-if="night.releasedAt"
                                            class="booking-released-label"
                                            >Inventory released</small
                                        ></span
                                    ><strong>{{ formatVnd(night.priceVnd) }} VND</strong>
                                </li>
                            </ul>
                            <div class="booking-policy-card">
                                <span class="eyebrow">CANCELLATION POLICY</span>
                                <p class="booking-policy">{{ selected.policySnapshot.terms }}</p>
                                <p class="booking-policy-deadline">
                                    Accepted deadline<strong>{{
                                        hotelTime(selected.cancellationDeadlineAt)
                                    }}</strong
                                    ><small>Ho Chi Minh City time</small>
                                </p>
                            </div>
                            <button
                                class="button button-dark booking-open-operations"
                                :disabled="busy || cancelling"
                                @click="detailTab = 'operations'"
                            >
                                Manage this stay <span aria-hidden="true">→</span>
                            </button>
                        </div>
                        <div v-show="detailTab === 'operations'" class="booking-detail-panel">
                            <p v-if="selected.status === 'PENDING_PAYMENT'">
                                Room operations open after online payment is confirmed. See Payments
                                for the attempt status.
                            </p>
                            <template v-else-if="selected.rooms">
                                <section
                                    v-if="selected.rooms.length > 1"
                                    aria-labelledby="booked-rooms-title"
                                >
                                    <h3 id="booked-rooms-title">Booked rooms</h3>
                                    <button
                                        v-for="unit in selected.rooms"
                                        :key="unit.position"
                                        type="button"
                                        class="booked-room-row"
                                        :aria-expanded="activeRoom === unit.position"
                                        :aria-controls="`booked-room-${unit.position}`"
                                        :disabled="busy || cancelling"
                                        @click="
                                            activeRoom =
                                                activeRoom === unit.position ? null : unit.position
                                        "
                                    >
                                        <span
                                            ><strong
                                                >Room {{ unit.position }} ·
                                                {{ unit.roomNameSnapshot }}</strong
                                            >
                                            <small
                                                >{{
                                                    unit.assignedRoom
                                                        ? `Assigned to ${unit.assignedRoom.number}`
                                                        : 'Unassigned'
                                                }}{{
                                                    unit.guestCount
                                                        ? ` · ${partyLabel(unit.guestCount, unit.childCount ?? undefined)}`
                                                        : ''
                                                }}</small
                                            >
                                        </span>
                                        <span
                                            class="booking-state"
                                            :class="`booking-state-${unit.status.toLowerCase()}`"
                                            >{{ bookingStatusLabel(unit.status) }}</span
                                        >
                                        <StaffIcon
                                            :name="activeRoom === unit.position ? 'more' : 'next'"
                                        />
                                    </button>
                                </section>
                                <div
                                    v-for="unit in selected.rooms"
                                    :key="`${selected.id}-${selected.version}-${unit.position}`"
                                    v-show="
                                        selected.rooms.length === 1 || activeRoom === unit.position
                                    "
                                    :id="`booked-room-${unit.position}`"
                                >
                                    <StaffBookingOperations
                                        :booking="{
                                            ...selected,
                                            ...unit,
                                            childCount: unit.childCount ?? undefined,
                                        }"
                                        :room-position="unit.position"
                                        :guest-count="unit.guestCount"
                                        :child-count="unit.childCount"
                                        :disabled="cancelling || busy"
                                        @busy="cancelling = $event"
                                        @reload="open(selected.id)"
                                        @completed="afterOperation"
                                    />
                                </div>
                            </template>
                            <StaffBookingOperations
                                v-else
                                :key="`${selected.id}-${selected.version}`"
                                :booking="selected"
                                :guest-count="selected.guests"
                                :child-count="selected.childCount"
                                :disabled="cancelling || busy"
                                @busy="cancelling = $event"
                                @reload="open(selected.id)"
                                @completed="afterOperation"
                            />
                            <details
                                v-if="
                                    (selected.status === 'CONFIRMED' && !selected.rooms) ||
                                    (selected.status === 'CHECKED_IN' &&
                                        (!selected.rooms ||
                                            selected.rooms.every(
                                                (unit) => unit.status === 'CHECKED_IN',
                                            )))
                                "
                                class="booking-secondary-action"
                            >
                                <summary>
                                    <span
                                        ><strong>{{
                                            selected.status === 'CHECKED_IN'
                                                ? 'Extend stay'
                                                : 'Change stay dates'
                                        }}</strong
                                        ><small
                                            >Review a new quote and the guest’s acceptance.</small
                                        ></span
                                    ><span aria-hidden="true">+</span>
                                </summary>
                                <StaffBookingChange
                                    :key="`change-${selected.id}-${selected.version}`"
                                    :booking="selected"
                                    :disabled="cancelling || busy"
                                    @busy="cancelling = $event"
                                    @reload="open(selected.id)"
                                    @completed="afterDateChange"
                                />
                            </details>
                            <details
                                v-if="selected.status === 'CONFIRMED'"
                                class="booking-secondary-action is-destructive"
                            >
                                <summary>
                                    <span
                                        ><strong>Cancel reservation</strong
                                        ><small
                                            >Check the accepted policy before releasing the
                                            stay.</small
                                        ></span
                                    ><span aria-hidden="true">+</span>
                                </summary>
                                <StaffBookingCancellation
                                    :key="`cancellation-${selected.id}-${selected.version}`"
                                    :booking-id="selected.id"
                                    :disabled="cancelling || busy"
                                    :status="selected.status"
                                    @busy="cancelling = $event"
                                    @cancelled="afterCancellation"
                                    @reload="open(selected.id)"
                                />
                            </details>
                        </div>
                        <div v-if="detailTab === 'services'" class="booking-detail-panel">
                            <StaffBookingServices
                                :key="selected.id"
                                :booking="selected"
                                @charged="refreshSelectedBooking"
                            />
                        </div>
                        <div v-if="detailTab === 'payments'" class="booking-detail-panel">
                            <StaffBookingPayments
                                :key="selected.id"
                                :booking-id="selected.id"
                                :disabled="busy"
                                @busy="cancelling = $event"
                                @changed="refreshSelectedBooking"
                            />
                        </div>
                        <div v-show="detailTab === 'history'" class="booking-detail-panel">
                            <header class="workflow-heading">
                                <div>
                                    <p class="eyebrow">THE RESERVATION RECORD</p>
                                    <h3>Activity</h3>
                                </div>
                                <span class="booking-time-zone">Hotel time · GMT+7</span>
                            </header>
                            <ol class="booking-activity-list">
                                <li v-for="(event, index) in selected.events" :key="index">
                                    <span class="booking-activity-dot" aria-hidden="true"></span>
                                    <div>
                                        <strong>{{ eventTitle(event.eventType) }}</strong><time
                                            :datetime="event.createdAt"
                                            >{{ hotelTime(event.createdAt) }}</time
                                        >
                                        <p
                                            v-if="
                                                event.previousStatus &&
                                                event.previousStatus !== event.newStatus
                                            "
                                            class="booking-activity-transition"
                                        >
                                            {{ bookingStatusLabel(event.previousStatus) }} →
                                            {{ bookingStatusLabel(event.newStatus) }}
                                        </p>
                                        <p v-if="event.reason" class="booking-activity-note">
                                            {{ event.reason }}
                                        </p>
                                    </div>
                                </li>
                            </ol>
                            <p v-if="selected.hasMoreEvents" class="checkout-note">
                                Showing the 20 most recent activities.
                            </p>
                            <h3>Accepted agreements</h3>
                            <p class="checkout-note">
                                Previous dates, nightly rates and terms remain available after an
                                accepted change.
                            </p>
                            <p v-if="!selected.agreements.length" class="operation-help">
                                No historical date changes have been recorded.
                            </p>
                            <details
                                v-for="(agreement, index) in selected.agreements"
                                :key="agreement.version"
                                class="booking-agreement"
                            >
                                <summary>
                                    <span
                                        ><strong
                                            >{{ agreement.snapshot.checkIn }} →
                                            {{ agreement.snapshot.checkOut }}</strong
                                        ><small
                                            >{{
                                                index === 0
                                                    ? 'Latest agreement'
                                                    : 'Earlier agreement'
                                            }}
                                            · Version {{ agreement.version }}</small
                                        ></span
                                    ><strong
                                        >{{ amount(agreement.snapshot.totalVnd) }}
                                        <small>VND</small></strong
                                    >
                                </summary>
                                <div class="booking-agreement-body">
                                    <p>{{ agreement.reason || 'Original accepted agreement' }}</p>
                                    <p class="checkout-note">
                                        Recorded {{ hotelTime(agreement.createdAt) }}
                                    </p>
                                    <ul class="booking-night-list">
                                        <li
                                            v-for="night in agreement.snapshot.nightlyRates"
                                            :key="night.date"
                                        >
                                            <span>{{ night.date }}</span><strong
                                                >{{ amount(night.priceVnd) }} VND</strong
                                            >
                                        </li>
                                    </ul>
                                    <p class="booking-policy">
                                        {{ agreement.snapshot.policy.terms }}
                                    </p>
                                    <p class="checkout-note">
                                        Cancellation deadline:
                                        {{ hotelTime(agreement.snapshot.cancellationDeadlineAt) }}
                                    </p>
                                </div>
                            </details>
                            <p v-if="selected.hasMoreAgreements" class="checkout-note">
                                Showing the 10 most recent accepted agreements.
                            </p>
                        </div>
                    </section>
                </div>
            </template>
        </main>
    </StaffShell>
</template>

<style scoped>
.reservation-export {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-bottom: 0.75rem;
}
.reservation-export .button {
    min-height: 44px;
    padding: 0.5rem 0.9rem;
}
.booked-room-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 0.55rem;
    width: 100%;
    min-height: 3.5rem;
    padding: 0.5rem 0.55rem;
    border-bottom: 1px solid var(--line);
    text-align: start;
    cursor: pointer;
}
.booked-room-row:is(:hover, [aria-expanded='true']) {
    background: #f0f2e9;
}
.booked-room-row strong,
.booked-room-row small {
    display: block;
    overflow-wrap: anywhere;
}
.booked-room-row small {
    color: var(--muted);
}
.booked-room-row .booking-state {
    font-size: 0.7rem;
    padding-inline: 0.5rem;
}
.reservations-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 1rem;
    margin: 0.75rem 0 1.25rem;
}
.reservations-heading h1 {
    font-size: clamp(1.9rem, 4vw, 3rem);
    line-height: 1.1;
}
.reservations-filter {
    padding: 0.75rem 1rem;
    border: 1px solid var(--line);
    border-radius: 0.6rem;
}
.reservation-filter-fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.65fr) minmax(0, 0.9fr) auto;
    align-items: end;
    gap: 0.75rem;
}
.reservation-filter-fields label {
    display: grid;
    gap: 0.2rem;
    min-width: 0;
}
.reservation-filter-fields :is(input, select) {
    width: 100%;
    min-height: 2.75rem;
    border: 1px solid var(--line);
    border-radius: 0.4rem;
    padding: 0.45rem;
}
.reservation-row {
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1.1fr) minmax(0, 0.8fr) auto;
    align-items: center;
    gap: 0.5rem 1rem;
    width: 100%;
    padding: 0.7rem 0.75rem;
    border-bottom: 1px solid var(--line);
    text-align: start;
    cursor: pointer;
}
.reservation-row:hover,
.reservation-row.is-selected {
    background: #f0f2e9;
}
.reservation-row small {
    display: block;
    color: var(--muted);
}
.reservation-identity,
.reservation-stay {
    min-width: 0;
    overflow-wrap: anywhere;
}
.reservation-total {
    justify-self: end;
    font-size: 0.875rem;
    font-weight: 600;
    text-align: end;
}
.reservation-total svg {
    margin-inline-start: 0.25rem;
}
.reservation-row .booking-state {
    justify-self: start;
    max-inline-size: 100%;
    white-space: normal;
}
.staff-bookings-layout:has(.booking-detail) .reservation-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
@media (max-width: 900px) {
    .reservation-row,
    .reservation-filter-fields {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}
@media (max-width: 480px) {
    .reservation-filter-fields .staff-date-range {
        grid-column: 1 / -1;
        grid-row: 2;
    }
    .reservation-filter-fields > label:first-child {
        grid-column: 1 / -1;
    }
}
</style>
