<script setup lang="ts">
import { computed, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { fetchAvailability } from '../../services/availability';
import {
    BookingRequestError,
    fetchBookingPolicy,
    submitBooking,
    fetchCheckoutStatus,
    type CheckoutReceipt,
    type BookingPolicy,
    type BookingReceipt,
} from '../../services/bookings';
import {
    clearSavedBooking,
    readSavedBooking,
    saveBooking,
    type BookingAttempt,
    type BookingSummary,
} from '../../services/booking-attempt';
import StaySearchForm from '../../components/rooms/StaySearchForm.vue';
import {
    cartPageLocation,
    optionsForRoomSlot,
    roomCartKey,
    roomCartLocation,
    roomParties,
    validRoomSelection,
    type ChosenRoom,
} from '../../utils/room-selection';
import { useRoomCartStore } from '../../stores/room-cart';
import type { AvailableRoom, StayQuery } from '../../types/availability';
import {
    defaultStay,
    formatDate,
    formatVnd,
    partyLabel,
    roomCountFromQuery,
    roomTypeIdFromQuery,
    stayFromQuery,
    stayQueryParams,
} from '../../utils/stay';
import { roomImage } from '../../content/hotel';
import type { GuestProfile } from '../../services/guest-account';
const props = defineProps<{
    profile: GuestProfile | null;
    onlineEnabled: boolean;
    googleEnabled: boolean;
}>();
const paymentChoice = ref<'HOTEL' | 'ONLINE_SANDBOX'>('HOTEL');

const route = useRoute();
const router = useRouter();
const cart = useRoomCartStore();
const cartPage = computed(() => route.name === 'room-cart');
const stay = computed(
    () => stayFromQuery(route.query) ?? (cartPage.value ? cart.draft?.stay : null) ?? null,
);
const savedContact = cart.contact?.owner === props.profile?.id ? cart.contact : undefined;
const guest = reactive({
    name: savedContact?.name ?? props.profile?.name ?? '',
    email: props.profile?.email ?? savedContact?.email ?? '',
    phone: savedContact?.phone ?? props.profile?.phone ?? '',
});
watch(guest, () => {
    cart.contact = { owner: props.profile?.id, ...guest };
});
const accepted = ref(false);
const loading = ref(false);
const submitting = ref(false);
const error = ref('');
const loadError = ref('');
const storageError = ref(false);
const room = ref<AvailableRoom | null>(null);
const group = computed(() => cartPage.value || route.params.id === 'group');
const roomCount = computed(() =>
    roomCountFromQuery(route.query.rooms, cartPage.value ? (cart.draft?.roomCount ?? 1) : 2),
);
const preferredRoomId = computed(
    () =>
        roomTypeIdFromQuery(route.query.preferredRoom) ??
        (cartPage.value && !route.query.rooms ? (cart.draft?.preferredRoomId ?? null) : null),
);
const groupOptions = ref<AvailableRoom[]>([]);
const cartStay = computed(
    () =>
        stay.value && {
            stay: stay.value,
            roomCount: roomCount.value,
            preferredRoomId: preferredRoomId.value,
        },
);
const currentCart = computed(() =>
    group.value &&
    cartStay.value &&
    cart.draft &&
    roomCartKey(cartStay.value) === roomCartKey(cart.draft)
        ? cart.draft
        : null,
);
const chosen = computed(() => currentCart.value?.rooms ?? []);
const editingSlot = computed(() => {
    const match = typeof route.query.view === 'string' && /^room-([1-4])$/.exec(route.query.view);
    const index = match ? Number(match[1]) - 1 : -1;
    return index < roomCount.value && index <= chosen.value.length ? index : -1;
});
const checkout = computed(() => editingSlot.value < 0 && groupReady.value);
const roomGuestCount = ref(1);
const sortRooms = ref<'recommended' | 'price' | 'capacity'>('recommended');
const priceLimit = ref('');
const showSearchFilters = window.matchMedia('(min-width: 900px)').matches;
const quotedRooms = computed(() =>
    roomParties(chosen.value, stay.value?.children).map((selection) => {
        const entry = groupOptions.value.find(
            (option) => option.roomType.id === selection.roomTypeId,
        );
        return entry ? { entry, guests: selection.guests, children: selection.children } : null;
    }),
);
const selectedRooms = computed(() => quotedRooms.value.filter((room) => room !== null));
const selectedCount = computed(() => selectedRooms.value.length);
const groupReady = computed(
    () =>
        selectedCount.value === roomCount.value &&
        currentCart.value !== null &&
        validRoomSelection(groupOptions.value, currentCart.value).length === roomCount.value &&
        (stay.value?.guests ?? 0) - (stay.value?.children ?? 0) >= roomCount.value &&
        selectedRooms.value.reduce((sum, room) => sum + (room.children ?? 0), 0) ===
            (stay.value?.children ?? 0) &&
        chosen.value.reduce((sum, selection) => sum + selection.guests, 0) === stay.value?.guests,
);
const groupName = computed(() =>
    selectedRooms.value
        .map(
            ({ entry, guests, children }) =>
                `${entry.roomType.name} (${partyLabel(guests, children)})`,
        )
        .join(', '),
);
const groupTotal = computed(() =>
    selectedRooms.value.reduce((sum, { entry }) => sum + BigInt(entry.roomSubtotal), 0n),
);
const slotOptions = computed(() =>
    editingSlot.value < 0
        ? []
        : optionsForSlot(chosen.value.slice(0, editingSlot.value), roomGuestCount.value),
);
const filteredRooms = computed(() => {
    const cap = Number(priceLimit.value);
    const options = slotOptions.value.filter((entry) => !cap || entry.roomSubtotal <= cap);
    if (sortRooms.value === 'price')
        options.sort((left, right) => left.roomSubtotal - right.roomSubtotal);
    if (sortRooms.value === 'capacity')
        options.sort((left, right) => right.roomType.maxGuests - left.roomType.maxGuests);
    return options;
});
const roomBudgetOptions = computed(() =>
    [...new Set(slotOptions.value.map((entry) => entry.roomSubtotal))].sort((a, b) => a - b),
);

function guestCountForSlot(previous: ChosenRoom[]): number {
    const remaining =
        (stay.value?.guests ?? 1) - previous.reduce((sum, room) => sum + room.guests, 0);
    return Math.max(1, Math.ceil(remaining / (roomCount.value - previous.length)));
}
function optionsForSlot(previous: ChosenRoom[], guests: number): AvailableRoom[] {
    return cartStay.value
        ? optionsForRoomSlot(groupOptions.value, cartStay.value, previous, guests)
        : [];
}

function applySelection(proposed: ChosenRoom[]): void {
    if (!cartStay.value) return;
    const draft = { ...cartStay.value, rooms: proposed };
    cart.save(draft);
}
function setView(view?: string) {
    if (!view || view === 'checkout') return router.push(cartPageLocation(currentCart.value));
    if (cartPage.value && currentCart.value)
        return router.push(roomCartLocation(currentCart.value, view));
    const { view: _previous, ...query } = route.query;
    return router.push({
        name: 'booking',
        params: { id: 'group' },
        query: { ...query, ...(view ? { view } : {}) },
    });
}
function removeCartRoom(position: number) {
    const draft = currentCart.value;
    if (!draft || cart.locked) return;
    const rooms = roomParties(draft.rooms, draft.stay.children).filter(
        (_, index) => index !== position,
    );
    const next = rooms.length
        ? {
              ...draft,
              rooms,
              roomCount: rooms.length,
              preferredRoomId: null,
              stay: {
                  ...draft.stay,
                  guests: rooms.reduce((sum, room) => sum + room.guests, 0),
                  ...(draft.stay.children === undefined
                      ? {}
                      : {
                            children: rooms.reduce((sum, room) => sum + (room.children ?? 0), 0),
                        }),
              },
          }
        : null;
    cart.save(next);
    void router.replace(cartPageLocation(next));
}
watch(
    [editingSlot, chosen],
    ([index]) => {
        priceLimit.value = '';
        if (index >= 0)
            roomGuestCount.value =
                chosen.value[index]?.guests ?? guestCountForSlot(chosen.value.slice(0, index));
    },
    { immediate: true },
);
async function chooseRoom(id: number): Promise<void> {
    if (!slotOptions.value.some((entry) => entry.roomType.id === id)) return;
    const index = editingSlot.value;
    const selection = { roomTypeId: id, guests: roomGuestCount.value };
    applySelection([...chosen.value.slice(0, index), selection, ...chosen.value.slice(index + 1)]);
    accepted.value = false;
    const next = chosen.value.length;
    await setView(next === index + 1 && next < roomCount.value ? `room-${next + 1}` : undefined);
}
async function updateStay(query: StayQuery, count: number): Promise<void> {
    priceLimit.value = '';
    const current = stay.value;
    if (
        current?.checkIn === query.checkIn &&
        current.checkOut === query.checkOut &&
        current.guests === query.guests &&
        current.children === query.children &&
        roomCount.value === count
    ) {
        await loadReview();
        return;
    }
    await router.replace({
        name: 'booking',
        params: { id: 'group' },
        query: {
            ...stayQueryParams(query),
            rooms: String(count),
            view: 'room-1',
        },
    });
}
const policy = ref<BookingPolicy | null>(null);
const pending = ref<BookingAttempt | null>(null);
const receipt = ref<BookingReceipt | CheckoutReceipt | null>(null);
const confirmedStay = ref<BookingSummary | null>(null);
watch([submitting, pending], ([sending, attempt]) => {
    cart.locked = sending || Boolean(attempt);
});
watch(chosen, () => {
    accepted.value = false;
});
const roomId = computed(() => roomTypeIdFromQuery(route.params.id));
const summaryStay = computed(() => pending.value?.input ?? stay.value);
const summaryName = computed(
    () =>
        pending.value?.roomName ??
        (group.value
            ? groupName.value || 'Your rooms'
            : (room.value?.roomType.name ?? 'Your room')),
);
const summaryTotal = computed(
    () =>
        pending.value?.input.reviewedTotalVnd ??
        String(group.value ? groupTotal.value : (room.value?.roomSubtotal ?? 0)),
);
const summaryPolicy = computed(() => pending.value?.policy ?? policy.value);
const detailLink = computed(() => ({
    name: 'room-detail',
    params: { id: roomId.value ?? 1 },
    query: route.query,
}));
let active: AbortController | undefined;

function restoreSavedBooking(): void {
    if (submitting.value) return;
    receipt.value = null;
    confirmedStay.value = null;
    pending.value = null;
    try {
        const saved = readSavedBooking(props.profile?.id);
        if (saved?.status === 'pending') pending.value = saved.attempt;
        if (
            (saved?.status === 'confirmed' || saved?.status === 'checkout') &&
            saved.summary.roomTypeId === roomId.value &&
            (saved.summary.roomCount === undefined ||
                saved.summary.roomCount === (group.value ? roomCount.value : 1)) &&
            saved.summary.checkIn === stay.value?.checkIn &&
            saved.summary.checkOut === stay.value?.checkOut &&
            saved.summary.guests === stay.value?.guests &&
            saved.summary.children === stay.value?.children
        ) {
            receipt.value = saved.receipt;
            confirmedStay.value = saved.summary;
        }
    } catch {
        storageError.value = true;
    }
}

function money(value: string): string {
    return new Intl.NumberFormat('en-GB').format(BigInt(value));
}

function deadline(value: string): string {
    return new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Ho_Chi_Minh',
    }).format(new Date(value));
}

async function loadReview(): Promise<void> {
    active?.abort();
    if (cartPage.value && !stay.value && receipt.value) return;
    restoreSavedBooking();
    loading.value = false;
    room.value = null;
    groupOptions.value = [];
    policy.value = null;
    accepted.value = false;
    loadError.value = '';
    const query = stay.value;
    const id = roomId.value;
    if (pending.value) {
        const original = pending.value.input;
        if (
            (original.rooms ? !group.value : route.params.id !== String(original.roomTypeId)) ||
            stay.value?.checkIn !== original.checkIn ||
            stay.value?.checkOut !== original.checkOut ||
            stay.value?.guests !== original.guests ||
            stay.value?.children !== original.children ||
            (original.rooms &&
                roomCount.value !== original.rooms.reduce((sum, room) => sum + room.quantity, 0))
        ) {
            await router.replace({
                name: 'booking',
                params: { id: original.rooms ? 'group' : original.roomTypeId },
                query: {
                    ...stayQueryParams(original),
                    ...(original.rooms
                        ? {
                              rooms: String(
                                  original.rooms.reduce((sum, room) => sum + room.quantity, 0),
                              ),
                          }
                        : {}),
                },
            });
        }
        return;
    }
    if (
        !query ||
        (!group.value && id === null) ||
        pending.value ||
        receipt.value ||
        storageError.value
    )
        return;
    const controller = new AbortController();
    active = controller;
    loading.value = true;
    try {
        const [availability, terms] = await Promise.all([
            fetchAvailability(query, controller.signal, group.value ? roomCount.value : undefined),
            fetchBookingPolicy(query.checkIn, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        if (group.value) {
            groupOptions.value = availability.data;
            const preferred = availability.data.find(
                ({ roomType }) => roomType.id === preferredRoomId.value,
            );
            if (!currentCart.value && preferred) {
                const proposed: ChosenRoom[] = [];
                for (let position = 0; position < roomCount.value; position++)
                    proposed.push({
                        roomTypeId: preferred.roomType.id,
                        guests: guestCountForSlot(proposed),
                    });
                if (cartStay.value) {
                    const rooms = validRoomSelection(groupOptions.value, {
                        ...cartStay.value,
                        rooms: proposed,
                    });
                    if (rooms.length) applySelection(rooms);
                }
            }
            if (editingSlot.value >= 0) {
                const position = editingSlot.value;
                roomGuestCount.value =
                    chosen.value[position]?.guests ??
                    guestCountForSlot(chosen.value.slice(0, position));
            }
        }
        room.value = availability.data.find((entry) => entry.roomType.id === id) ?? null;
        policy.value = terms;
    } catch {
        if (!controller.signal.aborted)
            loadError.value = 'We could not refresh your stay. Please try again.';
    } finally {
        if (active === controller) loading.value = false;
    }
}

watch(
    () => [
        route.params.id,
        route.query.checkIn,
        route.query.checkOut,
        route.query.guests,
        route.query.children,
        preferredRoomId.value,
        roomCount.value,
    ],
    () => void loadReview(),
    { immediate: true },
);
onScopeDispose(() => {
    active?.abort();
    cart.locked = false;
});

async function confirmBooking(): Promise<void> {
    if (submitting.value || receipt.value || storageError.value) return;
    error.value = '';
    if (!pending.value) {
        if (
            !accepted.value ||
            !policy.value ||
            !stay.value ||
            (group.value ? !checkout.value : !room.value || roomId.value === null)
        )
            return;
        if (!guest.name.trim() || !guest.email.trim() || !guest.phone.trim()) {
            error.value = 'Please complete your contact details.';
            return;
        }
        const selection = group.value
            ? {
                  rooms: selectedRooms.value.map(({ entry, guests, children }) => ({
                      roomTypeId: entry.roomType.id,
                      guests,
                      children,
                      quantity: 1,
                  })),
              }
            : roomId.value === null
              ? null
              : { roomTypeId: roomId.value };
        if (!selection) return;
        const attempt: BookingAttempt = {
            key: crypto.randomUUID(),
            roomName: summaryName.value,
            policy: { ...policy.value },
            input: {
                ...stay.value,
                paymentChoice: paymentChoice.value,
                ...selection,
                guest: {
                    name: guest.name.trim(),
                    email: guest.email.trim().toLowerCase(),
                    phone: guest.phone.trim(),
                },
                reviewedTotalVnd: summaryTotal.value,
                reviewedPolicyVersion: policy.value.version,
            },
        };
        try {
            // Persist before sending: a reload must replay the exact same request and key.
            saveBooking({ status: 'pending', attempt }, props.profile?.id);
            pending.value = attempt;
        } catch {
            error.value =
                'This browser could not save your request safely. Allow session storage before booking.';
            return;
        }
    }
    submitting.value = true;
    const attempt = pending.value;
    try {
        const result = await submitBooking(attempt.input, attempt.key);
        receipt.value = result;
        confirmedStay.value = {
            roomTypeId: attempt.input.roomTypeId ?? null,
            roomCount: attempt.input.rooms?.reduce((sum, room) => sum + room.quantity, 0) ?? 1,
            roomName: attempt.roomName,
            checkIn: attempt.input.checkIn,
            checkOut: attempt.input.checkOut,
            guests: attempt.input.guests,
            children: attempt.input.children,
        };
        guest.name = '';
        guest.email = '';
        guest.phone = '';
        try {
            saveBooking(
                result.status === 'PENDING_PAYMENT'
                    ? { status: 'checkout', receipt: result, summary: confirmedStay.value }
                    : { status: 'confirmed', receipt: result, summary: confirmedStay.value },
                props.profile?.id,
            );
            if (currentCart.value) cart.save(null);
        } catch {
            // If storage fails, the original persisted key still makes a reload safe to replay.
        }
        pending.value = null;
        if (result.status === 'PENDING_PAYMENT') await openCheckout(result);
    } catch (failure: unknown) {
        error.value = failure instanceof Error ? failure.message : 'Please retry this request.';
        if (failure instanceof BookingRequestError && failure.definitive) {
            try {
                clearSavedBooking(props.profile?.id);
                pending.value = null;
                accepted.value = false;
                if (failure.code !== 'VALIDATION_ERROR') await loadReview();
            } catch {
                storageError.value = true;
            }
        }
    } finally {
        submitting.value = false;
    }
}

async function openCheckout(result: CheckoutReceipt) {
    const latest = await fetchCheckoutStatus(result.attemptId).catch(() => null);
    if (!latest) {
        error.value = 'Payment status is temporarily unavailable. Try again to continue.';
        return;
    }
    if (latest.status === 'PENDING' && !latest.requiresReview) {
        window.location.assign(result.paymentUrl);
        return;
    }
    await router.push({ name: 'payment-result', hash: `#attempt=${result.attemptId}` });
}

function startAnotherStay(): void {
    try {
        clearSavedBooking(props.profile?.id);
        receipt.value = null;
        confirmedStay.value = null;
        if (currentCart.value) cart.save(null);
        guest.name = props.profile?.name ?? '';
        guest.email = props.profile?.email ?? '';
        guest.phone = props.profile?.phone ?? '';
        void loadReview();
    } catch {
        storageError.value = true;
    }
}
</script>

<template>
    <main id="main-content" class="checkout-page page-width">
        <section v-if="storageError" class="empty-state" role="alert">
            <h1>Let’s keep your request safe.</h1>
            <p>
                The saved request is unavailable. Please keep this tab and any booking reference.
                Booking cannot continue safely in this browser session.
            </p>
        </section>
        <section
            v-else-if="receipt?.status === 'PENDING_PAYMENT'"
            class="confirmation-panel"
            aria-labelledby="checkout-hold-title"
        >
            <p class="eyebrow">VNPAY SANDBOX</p>
            <h1 id="checkout-hold-title">Continue to <em>payment.</em></h1>
            <p>
                Your rooms are held until {{ deadline(receipt.expiresAt) }} hotel time. A
                confirmation email follows successful payment.
            </p>
            <p v-if="error" class="checkout-error" role="alert">{{ error }}</p>
            <button
                type="button"
                class="button button-dark"
                :disabled="submitting"
                @click="openCheckout(receipt)"
            >
                Continue to VNPAY
            </button>
        </section>
        <section
            v-else-if="receipt"
            class="confirmation-panel"
            aria-labelledby="confirmation-title"
        >
            <span class="confirmation-mark" aria-hidden="true">✓</span>
            <p class="eyebrow">A LITTLE TIME, JUST FOR YOU</p>
            <h1 id="confirmation-title">Your stay is <em>confirmed.</em></h1>
            <p>We look forward to welcoming you. Keep your booking reference for your records.</p>
            <dl class="confirmation-facts">
                <div v-if="confirmedStay">
                    <dt>Your stay</dt>
                    <dd>
                        {{ confirmedStay.roomName }}<br />{{ formatDate(confirmedStay.checkIn) }} —
                        {{ formatDate(confirmedStay.checkOut) }} ·
                        {{ partyLabel(confirmedStay.guests, confirmedStay.children) }}
                    </dd>
                </div>
                <div>
                    <dt>Booking reference</dt>
                    <dd class="booking-reference">{{ receipt.reference }}</dd>
                </div>
                <div>
                    <dt>Reservation total</dt>
                    <dd>{{ money(receipt.totalVnd) }} VND</dd>
                </div>
                <div>
                    <dt>Status</dt>
                    <dd>Confirmed</dd>
                </div>
            </dl>
            <p class="checkout-note">
                No payment has been collected. Keep this confirmation for your records.
            </p>
            <div class="confirmation-actions">
                <RouterLink
                    v-if="profile"
                    class="button button-outline"
                    :to="{ name: 'owned-reservation', params: { id: receipt.bookingId } }"
                    >Manage this reservation</RouterLink
                >
                <RouterLink v-else class="button button-outline" to="/booking-access"
                    >Manage reservation by email</RouterLink
                >
                <button class="button button-dark" @click="startAnotherStay">
                    Plan another stay
                </button>
            </div>
        </section>
        <template v-else>
            <nav class="breadcrumbs" aria-label="Breadcrumb">
                <RouterLink :to="{ name: 'rooms' }">Rooms</RouterLink>
                <span aria-hidden="true">/</span>
                <template v-if="roomId && !pending">
                    <RouterLink :to="detailLink">Room details</RouterLink>
                    <span aria-hidden="true">/</span>
                </template>
                <span aria-current="page">{{
                    editingSlot >= 0 ? 'Room results' : group ? 'Room cart' : 'Review and reserve'
                }}</span>
            </nav>
            <header class="checkout-heading" :class="{ 'room-results-heading': editingSlot >= 0 }">
                <h1>
                    {{
                        group && !pending
                            ? editingSlot < 0
                                ? 'Your room cart'
                                : 'Available rooms'
                            : 'Review your stay'
                    }}
                </h1>
                <p v-if="!group || pending || checkout">
                    Review the dates, payment choice and cancellation terms.
                </p>
            </header>
            <div v-if="!pending && (!stay || (!group && roomId === null))" class="empty-state">
                <h2>Let’s choose your stay first.</h2>
                <p>Select a room and valid dates before making a reservation.</p>
                <RouterLink class="button button-dark" :to="{ name: 'stay-search' }"
                    >Find your stay</RouterLink
                >
            </div>
            <StaySearchForm
                v-if="group && !pending && editingSlot >= 0 && !groupOptions.length"
                class="checkout-stay-search"
                :initial="stay ?? defaultStay()"
                :initial-room-count="roomCount"
                :loading="loading"
                @search="updateStay"
            />
            <div v-if="loading" class="detail-loading" role="status">
                <span class="loading-spinner"></span>
                <p>Refreshing your room and booking terms…</p>
            </div>
            <div v-else-if="loadError" class="empty-state" role="alert">
                <h2>A small pause.</h2>
                <p>{{ loadError }}</p>
                <button class="button button-dark" @click="loadReview">Try again</button>
            </div>
            <div
                v-else-if="
                    !pending &&
                    (group
                        ? groupOptions.length === 0 && !chosen.length
                        : roomId !== null && !room) &&
                    stay
                "
                class="empty-state"
            >
                <h2>
                    {{ group ? 'No matching room combination' : 'This corner is already taken.' }}
                </h2>
                <p>
                    {{
                        group
                            ? 'Try a different room count or choose new dates.'
                            : 'The room is unavailable for this stay. Choose another room or change your dates.'
                    }}
                </p>
                <RouterLink
                    class="button button-dark"
                    :to="{ name: 'stay-search', query: route.query }"
                    >Explore available rooms</RouterLink
                >
            </div>
            <section v-else-if="group && !pending && stay && !checkout" class="room-shopping">
                <template v-if="editingSlot >= 0">
                    <div class="room-results">
                        <details :open="showSearchFilters" class="room-search-rail">
                            <summary>Your stay &amp; filters</summary>
                            <StaySearchForm
                                :initial="stay"
                                :initial-room-count="roomCount"
                                :loading="loading"
                                compact
                                @search="updateStay"
                            />
                            <label class="results-filter">
                                Guests in room {{ editingSlot + 1 }}
                                <select v-model.number="roomGuestCount">
                                    <option
                                        v-for="count in stay.guests"
                                        :key="count"
                                        :value="count"
                                    >
                                        {{ count }} {{ count === 1 ? 'guest' : 'guests' }}
                                    </option>
                                </select>
                            </label>
                            <label v-if="roomBudgetOptions.length > 1" class="results-filter">
                                Maximum price for this room
                                <select v-model="priceLimit">
                                    <option value="">Any price</option>
                                    <option
                                        v-for="price in roomBudgetOptions"
                                        :key="price"
                                        :value="String(price)"
                                    >
                                        {{ formatVnd(price) }} VND
                                    </option>
                                </select>
                            </label>
                        </details>
                        <div class="room-result-list">
                            <header class="results-toolbar">
                                <div>
                                    <p class="results-stay">
                                        {{ formatDate(stay.checkIn) }} –
                                        {{ formatDate(stay.checkOut) }} ·
                                        {{ partyLabel(stay.guests, stay.children) }}
                                    </p>
                                    <h2>Room {{ editingSlot + 1 }} of {{ roomCount }}</h2>
                                    <p role="status">
                                        {{ filteredRooms.length }}
                                        {{ filteredRooms.length === 1 ? 'option' : 'options' }}
                                    </p>
                                </div>
                                <label class="results-filter">
                                    Sort rooms
                                    <select v-model="sortRooms">
                                        <option value="recommended">Recommended</option>
                                        <option value="price">Lowest stay price</option>
                                        <option value="capacity">Highest capacity</option>
                                    </select>
                                </label>
                            </header>
                            <p v-if="!filteredRooms.length" class="empty-state" role="status">
                                No rooms match these filters. Change the price limit or the guests
                                assigned to this room.
                            </p>
                            <ul v-else class="room-picker-options">
                                <li
                                    v-for="entry in filteredRooms"
                                    :key="entry.roomType.id"
                                    class="room-rate-card"
                                >
                                    <img
                                        :src="roomImage(entry.roomType.name).src"
                                        :alt="`Illustrative interior of ${entry.roomType.name}`"
                                        loading="lazy"
                                        width="440"
                                        height="300"
                                    />
                                    <div>
                                        <h2>{{ entry.roomType.name }}</h2>
                                        <p class="result-capacity">
                                            Up to {{ entry.roomType.maxGuests }} guests ·
                                            {{ entry.availableRooms }} available
                                        </p>
                                        <p class="result-description">
                                            {{ entry.roomType.description }}
                                        </p>
                                        <details>
                                            <summary>Price by night</summary>
                                            <dl class="nightly-breakdown">
                                                <div
                                                    v-for="night in entry.nightlyRates"
                                                    :key="night.date"
                                                >
                                                    <dt>{{ formatDate(night.date) }}</dt>
                                                    <dd>
                                                        {{ formatVnd(night.pricePerNight) }} VND
                                                    </dd>
                                                </div>
                                            </dl>
                                        </details>
                                        <p class="room-card-price">
                                            <strong>{{ formatVnd(entry.roomSubtotal) }} VND</strong>
                                            for this room and stay
                                        </p>
                                        <div class="result-room-actions">
                                            <RouterLink
                                                class="button button-outline"
                                                :to="{
                                                    name: 'room-detail',
                                                    params: { id: entry.roomType.id },
                                                    query: {
                                                        ...stayQueryParams(stay),
                                                        rooms: String(roomCount),
                                                        view: 'room-' + (editingSlot + 1),
                                                        from: 'results',
                                                        preferredRoom: route.query.preferredRoom,
                                                    },
                                                }"
                                                >View room</RouterLink
                                            >
                                            <button
                                                type="button"
                                                class="button button-dark"
                                                @click="chooseRoom(entry.roomType.id)"
                                            >
                                                Select {{ entry.roomType.name }}
                                            </button>
                                        </div>
                                    </div>
                                </li>
                            </ul>
                        </div>
                    </div>
                </template>
                <template v-else>
                    <p>
                        {{ chosen.length }} of {{ roomCount }} rooms selected ·
                        {{ partyLabel(stay.guests, stay.children) }}
                    </p>
                    <p
                        v-if="stay.guests - (stay.children ?? 0) < roomCount"
                        class="form-error"
                        role="status"
                    >
                        Change your party so each room has at least one adult.
                    </p>
                    <p
                        v-if="chosen.length === roomCount && !groupReady"
                        class="form-error"
                        role="status"
                    >
                        Review your room choices to continue. Availability or guest capacity has
                        changed.
                    </p>
                    <ol class="room-cart">
                        <li v-for="position in roomCount" :key="position">
                            <div>
                                <h2>Room {{ position }}</h2>
                                <p v-if="quotedRooms[position - 1]">
                                    {{ quotedRooms[position - 1]?.entry.roomType.name }} ·
                                    {{
                                        partyLabel(
                                            quotedRooms[position - 1]?.guests ?? 0,
                                            quotedRooms[position - 1]?.children,
                                        )
                                    }}
                                </p>
                                <p v-if="quotedRooms[position - 1]">
                                    {{
                                        formatVnd(
                                            quotedRooms[position - 1]?.entry.roomSubtotal ?? 0,
                                        )
                                    }}
                                    VND
                                </p>
                                <p v-else-if="chosen[position - 1]">
                                    This room is no longer available.
                                </p>
                            </div>
                            <div class="cart-room-actions">
                                <button
                                    type="button"
                                    class="button button-outline"
                                    :disabled="position > chosen.length + 1"
                                    @click="setView('room-' + position)"
                                >
                                    {{ chosen[position - 1] ? 'Change room' : 'Choose room' }}
                                </button>
                                <button
                                    v-if="chosen[position - 1]"
                                    type="button"
                                    class="button button-outline"
                                    :aria-label="`Remove room ${position}`"
                                    @click="removeCartRoom(position - 1)"
                                >
                                    Remove
                                </button>
                            </div>
                        </li>
                    </ol>
                    <div class="stay-total">
                        <span>{{ groupReady ? 'Order total' : 'Selected rooms subtotal' }}</span>
                        <strong>{{ money(summaryTotal) }} <small>VND</small></strong>
                    </div>
                </template>
            </section>
            <div v-else-if="pending || (stay && (checkout || room))" class="checkout-layout">
                <aside v-if="summaryStay" class="checkout-summary" aria-label="Your stay summary">
                    <img
                        v-if="!group"
                        :src="roomImage(summaryName).src"
                        :srcset="roomImage(summaryName).srcset"
                        sizes="(max-width: 540px) calc(100vw - 40px), (max-width: 700px) calc(100vw - 64px), (max-width: 900px) calc((100vw - 99px) / 2), (max-width: 1100px) calc((100vw - 149px) * 0.425), (max-width: 1392px) calc((100vw - 197px) * 0.425), 508px"
                        :alt="`Illustrative ${summaryName}`"
                        width="1536"
                        :height="roomImage(summaryName).height"
                        loading="lazy"
                        decoding="async"
                    />
                    <div class="checkout-summary-content">
                        <p class="eyebrow">YOUR STAY AT SEREIN</p>
                        <h2>{{ group && !pending ? 'Your order' : summaryName }}</h2>
                        <dl class="room-facts">
                            <div>
                                <dt>Arrival</dt>
                                <dd>{{ formatDate(summaryStay.checkIn) }}</dd>
                            </div>
                            <div>
                                <dt>Departure</dt>
                                <dd>{{ formatDate(summaryStay.checkOut) }}</dd>
                            </div>
                            <div>
                                <dt>Guests</dt>
                                <dd>
                                    {{ partyLabel(summaryStay.guests, summaryStay.children) }} ·
                                    {{
                                        pending?.input.rooms?.reduce(
                                            (sum, room) => sum + room.quantity,
                                            0,
                                        ) ?? (group ? selectedCount : 1)
                                    }}
                                    rooms
                                </dd>
                            </div>
                        </dl>
                        <dl v-if="!pending && room" class="nightly-breakdown">
                            <div v-for="night in room.nightlyRates" :key="night.date">
                                <dt>{{ formatDate(night.date) }}</dt>
                                <dd>{{ formatVnd(night.pricePerNight) }} VND</dd>
                            </div>
                        </dl>
                        <ol
                            v-if="group && !pending && selectedRooms.length"
                            class="cart-room-cards"
                        >
                            <li
                                v-for="({ entry, guests, children }, index) in selectedRooms"
                                :key="index"
                            >
                                <img
                                    :src="roomImage(entry.roomType.name).src"
                                    alt=""
                                    width="144"
                                    height="108"
                                    loading="lazy"
                                />
                                <div>
                                    <h3>Room {{ index + 1 }} · {{ entry.roomType.name }}</h3>
                                    <p>{{ partyLabel(guests, children) }}</p>
                                    <details>
                                        <summary>Nightly rates</summary>
                                        <dl class="nightly-breakdown">
                                            <div
                                                v-for="night in entry.nightlyRates"
                                                :key="night.date"
                                            >
                                                <dt>{{ formatDate(night.date) }}</dt>
                                                <dd>{{ formatVnd(night.pricePerNight) }} VND</dd>
                                            </div>
                                        </dl>
                                    </details>
                                    <strong>{{ formatVnd(entry.roomSubtotal) }} VND</strong>
                                </div>
                                <div class="cart-room-actions">
                                    <button
                                        type="button"
                                        class="button button-outline"
                                        @click="setView('room-' + (index + 1))"
                                    >
                                        Change room
                                    </button>
                                    <button
                                        type="button"
                                        class="button button-outline"
                                        :aria-label="`Remove room ${index + 1}`"
                                        @click="removeCartRoom(index)"
                                    >
                                        Remove
                                    </button>
                                </div>
                            </li>
                        </ol>
                        <RouterLink
                            v-if="
                                group &&
                                groupReady &&
                                !pending &&
                                roomCount < 4 &&
                                (stay?.guests ?? 20) < 20
                            "
                            class="button button-outline add-room-action"
                            :to="{ name: 'add-room' }"
                            >Add room</RouterLink
                        >
                        <div class="stay-total">
                            <span>{{
                                group && !pending && !groupReady
                                    ? 'Selected rooms subtotal'
                                    : 'Total for your stay'
                            }}</span><strong>{{ money(summaryTotal) }} <small>VND</small></strong>
                        </div>
                        <p class="checkout-note">
                            Local demo: the total is the sum of nightly room rates. No additional
                            taxes, fees or extras are calculated.
                        </p>
                        <RouterLink v-if="!pending && !group" class="text-link" :to="detailLink"
                            >Change your stay</RouterLink
                        >
                        <p v-if="pending && summaryPolicy" class="checkout-note">
                            Accepted terms: {{ summaryPolicy.terms }}.
                        </p>
                    </div>
                </aside>
                <section class="checkout-form-section">
                    <template v-if="pending">
                        <h2>
                            {{
                                submitting
                                    ? 'Making room for you.'
                                    : 'Let’s check your confirmation.'
                            }}
                        </h2>
                        <p>
                            Your request is saved in this tab. Retrying checks the same reservation
                            and cannot allocate another room for this request.
                        </p>
                        <p class="checkout-note">
                            Keep this tab until a confirmed result appears. Guest details and the
                            accepted price stay fixed while the result is uncertain.
                        </p>
                        <p v-if="error" class="checkout-error" role="alert">{{ error }}</p>
                        <button
                            class="button button-dark checkout-submit"
                            :disabled="submitting"
                            @click="confirmBooking"
                        >
                            {{ submitting ? 'Confirming your stay…' : 'Retry the same request' }}
                        </button>
                    </template>
                    <form v-else @submit.prevent="confirmBooking">
                        <p class="eyebrow">THE PERSON WE’LL WELCOME</p>
                        <h2>Your details.</h2>
                        <p>Enter the lead guest’s contact details. All fields are required.</p>
                        <RouterLink
                            v-if="!profile && googleEnabled"
                            class="button button-outline checkout-signin"
                            :to="{ name: 'guest-sign-in', query: { next: route.fullPath } }"
                            >Sign in to fill in your details</RouterLink
                        >
                        <div class="guest-fields">
                            <label
                                >Full name<input
                                    v-model="guest.name"
                                    name="name"
                                    autocomplete="name"
                                    required
                                    maxlength="120"
                            /></label>
                            <label
                                >Email address<input
                                    v-model="guest.email"
                                    :readonly="profile !== null"
                                    name="email"
                                    type="email"
                                    autocomplete="email"
                                    required
                                    maxlength="254"
                            /></label>
                            <label
                                >Phone number<input
                                    v-model="guest.phone"
                                    name="phone"
                                    type="tel"
                                    minlength="7"
                                    autocomplete="tel"
                                    required
                                    maxlength="32"
                            /></label>
                        </div>
                        <fieldset class="guest-fields">
                            <legend>Payment method</legend>
                            <label class="terms-checkbox"
                                ><input type="radio" v-model="paymentChoice" value="HOTEL" />Pay at
                                the hotel</label
                            >
                            <label v-if="onlineEnabled" class="terms-checkbox"
                                ><input
                                    type="radio"
                                    v-model="paymentChoice"
                                    value="ONLINE_SANDBOX"
                                />Pay online with VNPAY (sandbox)</label
                            >
                            <p v-if="paymentChoice === 'ONLINE_SANDBOX'">
                                We hold your rooms for 15 minutes while you complete the test
                                payment.
                            </p>
                        </fieldset>
                        <div v-if="summaryPolicy" class="checkout-policy">
                            <h3>A little peace of mind.</h3>
                            <p>{{ summaryPolicy.terms }}.</p>
                            <p>
                                Cancellation deadline:
                                {{ deadline(summaryPolicy.cancellationDeadlineAt) }} · hotel time
                                (UTC+7).
                            </p>
                            <p>Review cancellation eligibility in My reservations.</p>
                        </div>
                        <label class="terms-checkbox"
                            ><input v-model="accepted" type="checkbox" required /><span
                                >I have reviewed the stay, total price and cancellation terms.</span
                            ></label
                        >
                        <p v-if="error" class="checkout-error" role="alert">{{ error }}</p>
                        <button
                            class="button button-dark checkout-submit"
                            :disabled="!accepted || submitting || (group && !groupReady)"
                            type="submit"
                        >
                            {{
                                paymentChoice === 'HOTEL'
                                    ? 'Confirm stay and pay at the hotel'
                                    : 'Hold rooms and continue to VNPAY'
                            }}
                        </button>
                    </form>
                </section>
            </div>
        </template>
    </main>
</template>

<style scoped>
.checkout-signin {
    margin-block: 0.75rem;
}
.cart-room-cards {
    display: grid;
    gap: 0.75rem;
    margin-block: 1rem;
    padding: 0;
    list-style: none;
}
.cart-room-cards li {
    display: grid;
    grid-template-columns: minmax(3.75rem, 5rem) minmax(0, 1fr);
    gap: 0.65rem;
    padding: 0.75rem;
    border: 1px solid var(--line);
    border-radius: 0.65rem;
}
.cart-room-cards img {
    width: 100%;
    height: auto;
    aspect-ratio: 4 / 3;
    object-fit: cover;
    border-radius: 0.4rem;
}
.cart-room-cards h3 {
    font-size: 1.18rem;
}
.cart-room-cards summary {
    cursor: pointer;
    padding-block: 0.35rem;
}
.cart-room-cards strong {
    display: block;
    margin-top: 0.25rem;
}
.cart-room-actions {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
}
.cart-room-actions .button {
    min-height: 44px;
    padding: 0.45rem 0.75rem;
}
.add-room-action {
    width: 100%;
    margin-block: 0.25rem 0.75rem;
}
.confirmation-actions {
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-top: 1.5rem;
}
.checkout-stay-search {
    margin-bottom: 1.5rem;
}
.room-results-heading {
    padding-block: 1.25rem 2rem;
}
.room-results-heading h1 {
    font-size: clamp(2.5rem, 5vw, 4rem);
    margin: 0;
}
.room-shopping {
    max-width: 56rem;
    margin-inline: auto;
}
.room-shopping:has(.room-results) {
    max-width: none;
}
.room-results {
    display: grid;
    grid-template-columns: minmax(13rem, 0.75fr) minmax(0, 2.4fr);
    align-items: start;
    gap: clamp(1rem, 3vw, 2rem);
}
.room-search-rail {
    padding: 1rem;
    border: 1px solid var(--line);
    border-radius: 0.75rem;
    background: #f1f3eb;
}
.room-search-rail summary {
    cursor: pointer;
    font-weight: 600;
    padding-block: 0.4rem 0.75rem;
}
.room-search-rail :deep(.stay-search-fields) {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.65rem;
}
.room-search-rail :deep(.date-trigger-field) {
    padding-inline: 0.65rem;
}
.room-search-rail :deep(.date-trigger-field:last-child small) {
    padding-right: 0;
}
.room-search-rail :deep(.date-picker-trigger strong) {
    font-size: 0.875rem;
}
.room-search-rail :deep(.calendar-icon) {
    display: none;
}
.results-toolbar,
.result-room-actions {
    display: flex;
    align-items: end;
    flex-wrap: wrap;
    gap: 0.75rem 1rem;
    justify-content: space-between;
}
.results-toolbar h2 {
    font-size: 1.75rem;
}
.results-stay,
.result-capacity {
    color: var(--muted);
    font-size: 0.88rem;
}
.results-filter {
    display: grid;
    gap: 0.3rem;
    font-size: 0.88rem;
}
.room-search-rail .results-filter {
    margin-top: 1rem;
}
.results-filter select {
    min-height: 44px;
    border: 1px solid var(--line);
    border-radius: 0.35rem;
    background: white;
    padding: 0.3rem 0.65rem;
}
.room-picker-options,
.room-cart {
    padding: 0;
    list-style: none;
    display: grid;
    gap: 1rem;
    margin-block: 1rem;
}
.room-rate-card,
.room-cart li {
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 1rem;
}
.room-rate-card {
    display: grid;
    grid-template-columns: minmax(9rem, 1fr) minmax(0, 1.7fr);
    align-items: start;
    gap: 1.25rem;
    background: white;
}
.room-rate-card h2 {
    font-size: 1.7rem;
}
.result-description {
    margin-block: 0.45rem;
}
.result-room-actions {
    align-items: center;
}
.room-rate-card img {
    width: 100%;
    aspect-ratio: 4/3;
    object-fit: cover;
    border-radius: 5px;
}
.room-rate-card details,
.room-card-price {
    margin-block: 0.75rem;
}
.room-rate-card summary {
    font-weight: 600;
    cursor: pointer;
}
.room-cart li {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
}
@media (max-width: 899px) {
    .room-results {
        grid-template-columns: minmax(0, 1fr);
    }
}
@media (max-width: 560px) {
    .room-rate-card {
        grid-template-columns: 1fr;
    }
}
</style>
