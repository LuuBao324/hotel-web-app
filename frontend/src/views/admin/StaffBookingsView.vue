<script setup lang="ts">
import { computed, nextTick, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import StaffBookingCancellation from '../../components/bookings/StaffBookingCancellation.vue';
import StaffBookingOperations from '../../components/bookings/StaffBookingOperations.vue';
import StaffBookingChange from '../../components/bookings/StaffBookingChange.vue';
import { bookingStatusLabel } from '../../services/booking-status';
import { useStaffSession } from '../../stores/staff-session';
import {
    staffBookingsApi,
    StaffBookingApiError,
    type BookingFilters,
    type StaffBooking,
    type StaffBookingDetail,
    type CancellationReceipt,
} from '../../services/staff-bookings';
import { formatVnd } from '../../utils/stay';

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
    status: route.query.status === 'CONFIRMED' ? 'CONFIRMED' : '',
    reference: typeof route.query.reference === 'string' ? route.query.reference : '',
});
const applied = ref<BookingFilters | null>(null);
const bookings = ref<StaffBooking[]>([]);
const selected = ref<StaffBookingDetail | null>(null);
const nextCursor = ref<string | null>(null);
const busy = ref(false);
const cancelling = ref(false);
const cancellationSuccess = ref('');
const loaded = ref(false);
const error = ref('');
const detailHeading = ref<HTMLHeadingElement | null>(null);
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
                  ...(form.status ? { status: form.status } : {}),
                  ...(form.reference.trim()
                      ? { reference: form.reference.trim().toUpperCase() }
                      : {}),
              };
    if (more && !nextCursor.value) return;
    busy.value = true;
    error.value = '';
    selected.value = null;
    if (!more) {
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
async function open(id: string): Promise<void> {
    if (busy.value || cancelling.value || session.busy || !permitted.value) return;
    busy.value = true;
    error.value = '';
    selected.value = null;
    try {
        const detail = await session.authorized((token) => staffBookingsApi.detail(token, id));
        if (!alive || !permitted.value) return;
        selected.value = detail;
        bookings.value = bookings.value.map((booking) =>
            booking.id === detail.id ? { ...booking, status: detail.status } : booking,
        );
        await nextTick();
        detailHeading.value?.focus();
    } catch (value) {
        if (alive && permitted.value) await failed(value);
    } finally {
        if (alive) busy.value = false;
    }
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
void load();
</script>

<template>
    <StaffShell>
        <main id="main-content" class="page-width staff-bookings">
            <RouterLink class="text-link" :to="{ name: 'staff-home' }">← Workspace</RouterLink>
            <header class="catalogue-heading">
                <div>
                    <p class="eyebrow">BEHIND EVERY STAY</p>
                    <h1>The arrivals book.</h1>
                    <p>Find a stay. Review what was agreed.</p>
                </div>
            </header>
            <div v-if="error" ref="errorBanner" class="form-error" role="alert" tabindex="-1">
                {{ error }}
            </div>
            <p v-if="cancellationSuccess && permitted" class="staff-success" role="status">
                {{ cancellationSuccess }}
            </p>
            <template v-if="permitted && !session.busy">
                <form class="calendar-range" @submit.prevent="load(false)">
                    <fieldset :disabled="busy || cancelling">
                        <div class="guest-fields">
                            <label
                                >Arrival from<input v-model="form.arrivalFrom" type="date" required
                            /></label>
                            <label
                                >Arrival before (excluded)<input
                                    v-model="form.arrivalTo"
                                    type="date"
                                    required
                            /></label>
                            <label
                                >Status<select v-model="form.status">
                                    <option value="">All statuses</option>
                                    <option value="CONFIRMED">Confirmed</option>
                                    <option value="CANCELLED">Cancelled</option>
                                    <option value="CHECKED_IN">Checked in</option>
                                    <option value="CHECKED_OUT">Checked out</option>
                                    <option value="NO_SHOW">No-show</option>
                                </select></label
                            >
                            <label
                                >Exact booking reference (optional)<input
                                    v-model="form.reference"
                                    maxlength="26"
                                    placeholder="H-…"
                            /></label>
                        </div>
                        <p class="checkout-note">
                            Search by arrival date, up to 93 days. A reference search also uses this
                            date range. Contact details appear only when you open a booking.
                        </p>
                        <button class="button button-dark" type="submit">
                            {{ busy ? 'Loading…' : 'Search / refresh bookings' }}
                        </button>
                    </fieldset>
                </form>
                <p v-if="applied" class="checkout-note">
                    Showing arrivals from {{ applied.arrivalFrom }} to before
                    {{ applied.arrivalTo }} · {{ applied.status || 'All statuses'
                    }}{{ applied.reference ? ` · ${applied.reference}` : '' }}. Edit filters and
                    search to apply a new range.
                </p>
                <div class="staff-bookings-layout">
                    <section aria-label="Bookings" class="booking-list">
                        <p v-if="busy" role="status">Loading booking information…</p>
                        <p
                            v-else-if="loaded && !bookings.length"
                            class="staff-session-card"
                            role="status"
                        >
                            No bookings match these filters.
                        </p>
                        <article
                            v-for="booking in bookings"
                            :key="booking.id"
                            class="catalogue-row"
                        >
                            <div class="catalogue-row-top">
                                <div>
                                    <p class="booking-reference">{{ booking.reference }}</p>
                                    <h2>{{ booking.guestName }}</h2>
                                </div>
                                <span
                                    class="catalogue-status"
                                    :class="{ 'is-published': booking.status === 'CONFIRMED' }"
                                    >{{ bookingStatusLabel(booking.status) }}</span
                                >
                            </div>
                            <p class="catalogue-description">
                                {{ booking.roomNameSnapshot }} · {{ booking.guests }} guest(s)
                            </p>
                            <p>{{ booking.checkIn }} → {{ booking.checkOut }}</p>
                            <div class="catalogue-row-bottom">
                                <strong>{{ amount(booking.totalVnd) }} VND</strong
                                ><button
                                    class="text-link"
                                    :disabled="busy || cancelling"
                                    :aria-label="`View booking ${booking.reference}`"
                                    @click="open(booking.id)"
                                >
                                    View details
                                </button>
                            </div>
                        </article>
                        <button
                            v-if="nextCursor"
                            class="button button-dark catalogue-more"
                            :disabled="busy || cancelling"
                            @click="load(true)"
                        >
                            Load more bookings
                        </button>
                    </section>
                    <section
                        v-if="selected"
                        class="staff-session-card booking-detail"
                        aria-labelledby="booking-detail-title"
                    >
                        <p class="eyebrow">THE ACCEPTED STAY</p>
                        <h2 id="booking-detail-title" ref="detailHeading" tabindex="-1">
                            {{ selected.reference }}
                        </h2>
                        <p>{{ selected.status }} · {{ selected.roomNameSnapshot }}</p>
                        <dl class="room-facts">
                            <div>
                                <dt>Guest</dt>
                                <dd>{{ selected.guestName }}</dd>
                            </div>
                            <div>
                                <dt>Email</dt>
                                <dd>{{ selected.guestEmail }}</dd>
                            </div>
                            <div>
                                <dt>Phone</dt>
                                <dd>{{ selected.guestPhone }}</dd>
                            </div>
                            <div>
                                <dt>Stay</dt>
                                <dd>{{ selected.checkIn }} → {{ selected.checkOut }}</dd>
                            </div>
                            <div>
                                <dt>Guests</dt>
                                <dd>{{ selected.guests }}</dd>
                            </div>
                            <div>
                                <dt>Total / room subtotal</dt>
                                <dd>
                                    {{ amount(selected.totalVnd) }} /
                                    {{ amount(selected.roomSubtotalVnd) }} VND
                                </dd>
                            </div>
                            <div>
                                <dt>Created · hotel time</dt>
                                <dd>{{ hotelTime(selected.createdAt) }}</dd>
                            </div>
                            <div>
                                <dt>Cancellation deadline · hotel time</dt>
                                <dd>{{ hotelTime(selected.cancellationDeadlineAt) }}</dd>
                            </div>
                        </dl>
                        <h3>Accepted nightly prices</h3>
                        <ul class="booking-night-list">
                            <li v-for="night in selected.nights" :key="night.date">
                                <span
                                    >{{ night.date
                                    }}{{ night.releasedAt ? ' · released' : '' }}</span
                                ><strong>{{ formatVnd(night.priceVnd) }} VND</strong>
                            </li>
                        </ul>
                        <h3>Accepted cancellation policy</h3>
                        <p class="booking-policy">{{ selected.policySnapshot.terms }}</p>
                        <p class="checkout-note">
                            Policy {{ selected.policySnapshot.version }}. Catalogue and rate edits
                            do not change this agreement.
                        </p>
                        <h3>Recent history</h3>
                        <ol class="booking-history">
                            <li v-for="(event, index) in selected.events" :key="index">
                                <strong>{{ event.eventType }}</strong> ·
                                {{ hotelTime(event.createdAt) }}
                                <p>
                                    {{ event.previousStatus ?? 'New booking' }} →
                                    {{ event.newStatus }}
                                </p>
                                <p v-if="event.reason">{{ event.reason }}</p>
                            </li>
                        </ol>
                        <p v-if="selected.hasMoreEvents" class="checkout-note">
                            Showing the 20 most recent events.
                        </p>
                        <h3>Accepted agreement history</h3>
                        <p v-if="!selected.agreements.length">
                            No historical date changes have been recorded.
                        </p>
                        <details v-for="agreement in selected.agreements" :key="agreement.version">
                            <summary>
                                Version {{ agreement.version }} · {{ agreement.snapshot.checkIn }} →
                                {{ agreement.snapshot.checkOut }} ·
                                {{ amount(agreement.snapshot.totalVnd) }} VND
                            </summary>
                            <p>
                                {{ agreement.reason || 'Original accepted agreement' }} ·
                                {{ hotelTime(agreement.createdAt) }}
                            </p>
                            <ul>
                                <li
                                    v-for="night in agreement.snapshot.nightlyRates"
                                    :key="night.date"
                                >
                                    {{ night.date }} · {{ amount(night.priceVnd) }} VND
                                </li>
                            </ul>
                            <p>
                                {{ agreement.snapshot.policy.terms }}<br />Cancellation deadline:
                                {{ hotelTime(agreement.snapshot.cancellationDeadlineAt) }}
                            </p>
                        </details>
                        <p v-if="selected.hasMoreAgreements" class="checkout-note">
                            Showing the 10 most recent accepted agreements.
                        </p>
                        <StaffBookingChange
                            :key="`change-${selected.id}-${selected.version}`"
                            :booking="selected"
                            :disabled="cancelling || busy"
                            @busy="cancelling = $event"
                            @reload="open(selected.id)"
                            @completed="open(selected.id)"
                        />
                        <StaffBookingOperations
                            :key="`${selected.id}-${selected.version}`"
                            :booking="selected"
                            :disabled="cancelling || busy"
                            @busy="cancelling = $event"
                            @reload="open(selected.id)"
                            @completed="open(selected.id)"
                        />
                        <StaffBookingCancellation
                            :key="`cancellation-${selected.id}-${selected.version}`"
                            :booking-id="selected.id"
                            :disabled="cancelling || busy"
                            :status="selected.status"
                            @busy="cancelling = $event"
                            @cancelled="afterCancellation"
                            @reload="open(selected.id)"
                        />
                        <button
                            class="text-link"
                            :disabled="busy || cancelling"
                            @click="selected = null"
                        >
                            Close details
                        </button>
                    </section>
                </div>
            </template>
        </main>
    </StaffShell>
</template>
