<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, ref } from 'vue';
import DatePicker from '../ui/DatePicker.vue';
import StaffIcon from '../ui/StaffIcon.vue';
import { fetchAvailability } from '../../services/availability';
import { fetchBookingPolicy, type BookingInput, type BookingPolicy } from '../../services/bookings';
import {
    staffBookingsApi,
    StaffBookingApiError,
    type DeskBookingSource,
} from '../../services/staff-bookings';
import { useStaffSession } from '../../stores/staff-session';
import type { AvailableRoom } from '../../types/availability';
import { formatDate, formatVnd } from '../../utils/stay';

const { today } = defineProps<{ today: string }>();
const emit = defineEmits<{ created: [id: string, reference: string]; close: [] }>();
const dialog = ref<HTMLDialogElement | null>(null);
const heading = ref<HTMLHeadingElement | null>(null);
const review = ref<HTMLLegendElement | null>(null);
onMounted(() => {
    dialog.value?.showModal();
    heading.value?.focus();
});
const session = useStaffSession();
const lifetime = new AbortController();
onScopeDispose(() => lifetime.abort());

const checkIn = ref(today);
const checkOut = ref('');
const count = ref(1);
const slots = ref<{ roomTypeId: number; guests: number }[]>([]);
const rooms = ref<AvailableRoom[]>([]);
const policy = ref<BookingPolicy | null>(null);
const source = ref<DeskBookingSource>('WALK_IN');
const name = ref('');
const email = ref('');
const phone = ref('');
const accepted = ref(false);
const busy = ref(false);
const error = ref('');
const pending = ref<{ key: string; booking: BookingInput; source: DeskBookingSource } | null>(null);
function close() {
    if (!busy.value && !pending.value) emit('close');
}
const total = computed(() => {
    if (!policy.value) return null;
    const used = new Map<number, number>();
    let amount = 0n;
    for (const slot of slots.value) {
        const room = rooms.value.find((option) => option.roomType.id === slot.roomTypeId);
        if (
            !room ||
            !Number.isInteger(slot.guests) ||
            slot.guests < 1 ||
            slot.guests > room.roomType.maxGuests
        )
            return null;
        const quantity = (used.get(slot.roomTypeId) ?? 0) + 1;
        if (quantity > room.availableRooms) return null;
        used.set(slot.roomTypeId, quantity);
        amount += BigInt(room.roomSubtotal);
    }
    return amount.toString();
});
const guests = computed(() => slots.value.reduce((sum, slot) => sum + slot.guests, 0));

function clearQuote() {
    policy.value = null;
    rooms.value = [];
    slots.value = [];
    accepted.value = false;
    error.value = '';
}

async function editStay() {
    clearQuote();
    await nextTick();
    heading.value?.focus();
}

async function search() {
    if (busy.value || pending.value) return;
    clearQuote();
    busy.value = true;
    try {
        const [availability, terms] = await Promise.all([
            fetchAvailability(
                { checkIn: checkIn.value, checkOut: checkOut.value, guests: 1 },
                lifetime.signal,
            ),
            fetchBookingPolicy(checkIn.value, lifetime.signal),
        ]);
        if (lifetime.signal.aborted) return;
        if (availability.data.reduce((sum, room) => sum + room.availableRooms, 0) < count.value) {
            error.value = 'There are too few rooms for these dates.';
            return;
        }
        rooms.value = availability.data;
        slots.value = Array.from({ length: count.value }, () => ({ roomTypeId: 0, guests: 1 }));
        policy.value = terms;
        await nextTick();
        review.value?.focus();
    } catch (failure) {
        if (!lifetime.signal.aborted)
            error.value =
                failure instanceof Error ? failure.message : 'Could not check availability.';
    } finally {
        busy.value = false;
    }
}

async function save() {
    if (busy.value) return;
    if (!pending.value) {
        if (!policy.value || total.value === null || guests.value > 20 || !accepted.value) return;
        pending.value = {
            key: crypto.randomUUID(),
            source: source.value,
            booking: {
                checkIn: checkIn.value,
                checkOut: checkOut.value,
                guests: guests.value,
                rooms: slots.value.map((slot) => ({ ...slot, quantity: 1 })),
                guest: { name: name.value, email: email.value, phone: phone.value },
                paymentChoice: 'HOTEL',
                reviewedTotalVnd: total.value,
                reviewedPolicyVersion: policy.value.version,
            },
        };
    }
    const attempt = pending.value;
    busy.value = true;
    error.value = '';
    try {
        const receipt = await session.authorized((token) =>
            staffBookingsApi.create(token, attempt.source, attempt.booking, attempt.key),
        );
        if (!lifetime.signal.aborted) emit('created', receipt.bookingId, receipt.reference);
    } catch (failure) {
        if (lifetime.signal.aborted) return;
        if (
            failure instanceof StaffBookingApiError &&
            ['ROOM_UNAVAILABLE', 'PRICE_CHANGED', 'POLICY_CHANGED', 'STAY_EXPIRED'].includes(
                failure.code,
            )
        ) {
            pending.value = null;
            clearQuote();
        } else if (failure instanceof StaffBookingApiError && failure.code === 'VALIDATION_ERROR') {
            pending.value = null;
        }
        error.value =
            failure instanceof Error ? failure.message : 'Could not confirm the reservation.';
    } finally {
        busy.value = false;
    }
}
</script>

<template>
    <dialog
        ref="dialog"
        class="desk-booking"
        aria-labelledby="desk-booking-title"
        @cancel.self.prevent="close"
    >
        <header class="desk-header">
            <div>
                <h2 id="desk-booking-title" ref="heading" tabindex="-1">Create reservation</h2>
                <p>{{ policy ? 'Rooms, guest and payment' : 'Stay dates and room count' }}</p>
            </div>
            <button
                type="button"
                class="button button-outline"
                :disabled="busy || !!pending"
                @click="close"
            >
                <StaffIcon name="close" /> Close
            </button>
        </header>
        <div class="desk-content">
            <form v-if="!policy" class="desk-fields" @submit.prevent="search">
                <DatePicker
                    v-model:start="checkIn"
                    v-model:end="checkOut"
                    label="Stay dates"
                    start-label="Check-in"
                    end-label="Check-out"
                    :min-date="today"
                    :max-days="30"
                    :disabled="busy || !!pending"
                    @update:start="clearQuote"
                    @update:end="clearQuote"
                />
                <label>
                    Rooms
                    <select
                        v-model.number="count"
                        :disabled="busy || !!pending"
                        @change="clearQuote"
                    >
                        <option v-for="n in 4" :key="n" :value="n">{{ n }}</option>
                    </select>
                </label>
                <button class="button button-outline" :disabled="busy || !!pending || !checkOut">
                    <StaffIcon name="search" /> Check availability
                </button>
            </form>
            <form v-if="policy" @submit.prevent="save">
                <div class="desk-stay">
                    <strong>{{ formatDate(checkIn) }} → {{ formatDate(checkOut) }}</strong>
                    <button
                        type="button"
                        class="text-link"
                        :disabled="busy || !!pending"
                        @click="editStay"
                    >
                        <StaffIcon name="edit" /> Edit dates or room count
                    </button>
                </div>
                <fieldset :disabled="busy || !!pending">
                    <legend ref="review" tabindex="-1">Room selection</legend>
                    <div
                        v-for="(slot, index) in slots"
                        :key="index"
                        class="desk-fields"
                        @change="accepted = false"
                    >
                        <label>
                            Room {{ index + 1 }}
                            <select v-model.number="slot.roomTypeId" required>
                                <option disabled :value="0">Choose a room type</option>
                                <option
                                    v-for="room in rooms"
                                    :key="room.roomType.id"
                                    :value="room.roomType.id"
                                >
                                    {{ room.roomType.name }} ·
                                    {{ formatVnd(room.roomSubtotal) }} VND per stay ·
                                    {{ room.roomType.maxGuests }} guests max ·
                                    {{ room.availableRooms }} left
                                </option>
                            </select>
                        </label>
                        <label
                            >Guests
                            <input
                                v-model.number="slot.guests"
                                type="number"
                                min="1"
                                max="20"
                                required
                        /></label>
                    </div>
                    <p
                        v-if="
                            slots.every((slot) => slot.roomTypeId) &&
                            (total === null || guests > 20)
                        "
                        class="form-error"
                    >
                        Check each room's guest limit, the room stock and the 20-guest limit per
                        reservation.
                    </p>
                </fieldset>
                <fieldset :disabled="busy || !!pending">
                    <legend>Guest details</legend>
                    <div class="desk-fields">
                        <label
                            >Guest name
                            <input v-model.trim="name" autocomplete="off" required maxlength="120"
                        /></label>
                        <label
                            >Email
                            <input
                                v-model.trim="email"
                                type="email"
                                autocomplete="off"
                                required
                                maxlength="254"
                        /></label>
                        <label
                            >Phone
                            <input
                                v-model.trim="phone"
                                type="tel"
                                autocomplete="off"
                                required
                                minlength="7"
                                maxlength="32"
                        /></label>
                        <label>
                            Booking source
                            <select v-model="source">
                                <option value="WALK_IN">Walk-in</option>
                                <option value="PHONE">Phone</option>
                            </select>
                        </label>
                    </div>
                </fieldset>
                <fieldset class="desk-payment" :disabled="busy || !!pending">
                    <legend>Pay at hotel</legend>
                    <p v-if="total !== null">
                        <strong>{{ formatVnd(BigInt(total)) }} VND</strong> due at the hotel
                    </p>
                    <p>{{ policy.terms }}</p>
                    <label
                        ><input v-model="accepted" type="checkbox" required /> The guest accepted
                        this price and the booking terms.</label
                    >
                </fieldset>
                <button
                    class="button button-dark"
                    :disabled="busy || (!pending && (total === null || guests > 20 || !accepted))"
                >
                    <StaffIcon :name="pending ? 'retry' : 'check'" />
                    {{ pending ? 'Retry confirmation' : 'Confirm reservation' }}
                </button>
            </form>
            <p v-if="busy" role="status">Working…</p>
            <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        </div>
    </dialog>
</template>

<style scoped>
.desk-booking {
    width: min(calc(100% - 2rem), 46rem);
    max-height: calc(100dvh - 2rem);
    margin: auto;
    padding: 0;
    overflow: auto;
    color: var(--ink);
    background: var(--paper);
    border: 1px solid var(--line);
    border-radius: 0.75rem;
}
.desk-booking::backdrop {
    background: rgb(22 37 31 / 55%);
}
.desk-header,
.desk-stay {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.75rem;
}
.desk-header,
.desk-content {
    padding: clamp(1rem, 3vw, 1.5rem);
}
.desk-header {
    border-bottom: 1px solid var(--line);
}
.desk-header h2 {
    font-size: 1.5rem;
}
.desk-header p {
    color: var(--muted);
}
.desk-booking fieldset {
    padding: 0;
    margin-block: 1rem;
}
.desk-booking legend {
    font-weight: 600;
}
.desk-payment p {
    margin-block: 0.5rem;
}
.desk-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    align-items: end;
    gap: 0.75rem;
    margin-block: 0.75rem;
}
.desk-fields label {
    display: grid;
    gap: 0.25rem;
    min-width: 0;
}
.desk-fields :is(input, select) {
    width: 100%;
    padding: 0.55rem;
    min-height: 2.75rem;
    border: 1px solid var(--line);
    border-radius: 0.4rem;
}
.desk-booking form > button {
    justify-self: start;
    margin-top: 0.75rem;
}
</style>
