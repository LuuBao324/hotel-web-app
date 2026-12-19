<script setup lang="ts">
import { computed, onMounted, onScopeDispose, reactive, ref } from 'vue';
import { useStaffSession } from '../../stores/staff-session';
import { addDays, formatDate, formatVnd, hotelToday } from '../../utils/stay';
import type { StaffBookingDetail } from '../../services/staff-bookings';
import { hotelServicesApi, type HotelService } from '../../services/hotel-services';
import {
    bookingServicesApi,
    serviceStatusLabel,
    type BookingServiceRequest,
    type ServiceAction,
    type ServiceRequestInput,
} from '../../services/booking-services';

const props = defineProps<{ booking: StaffBookingDetail }>();
const emit = defineEmits<{ charged: [] }>();
const session = useStaffSession();
const actorId = session.state.staff?.id;
const controller = new AbortController();
const today = hotelToday();
const minimum = computed(() => (props.booking.checkIn > today ? props.booking.checkIn : today));
const active = computed(
    () => props.booking.status === 'CONFIRMED' || props.booking.status === 'CHECKED_IN',
);
const form = reactive({ serviceId: 0, quantity: 1, date: minimum.value });
const requests = ref<BookingServiceRequest[]>([]);
const options = ref<HotelService[]>([]);
const cursor = ref<number | null>(null);
const service = computed(() => options.value.find((option) => option.id === form.serviceId));
const earliestServiceDate = computed(() => {
    const earliest = addDays(today, service.value?.advanceNoticeDays ?? 0);
    return earliest > minimum.value ? earliest : minimum.value;
});
const maxQuantity = computed(() => (service.value?.unit === 'PER_STAY' ? 1 : props.booking.guests));
const busy = ref(false);
const error = ref('');
const status = ref('');
const chargeTarget = ref<string>();
const reverseTarget = ref<string>();
const reversalReason = ref('');
const rescheduleTarget = ref<string>();
const rescheduleDate = ref('');
let pending: { signature: string; request: ServiceRequestInput } | undefined;
const estimate = computed(() =>
    service.value && Number.isSafeInteger(form.quantity)
        ? formatVnd(BigInt(service.value.priceVnd) * BigInt(form.quantity))
        : '0',
);
function permitted() {
    return (
        !controller.signal.aborted && session.authenticated && session.state.staff?.id === actorId
    );
}
async function run(work: () => Promise<void>) {
    if (busy.value || !permitted()) return;
    busy.value = true;
    status.value = '';
    error.value = '';
    try {
        await work();
    } catch (failure) {
        if (permitted())
            error.value =
                failure instanceof Error
                    ? failure.message
                    : 'Could not confirm the service request.';
    } finally {
        busy.value = false;
    }
}
function refresh(more = false) {
    return run(async () => {
        const page = await hotelServicesApi.listPublic(
            more ? cursor.value : null,
            controller.signal,
        );
        if (!permitted()) return;
        options.value = more ? [...options.value, ...page.data] : page.data;
        cursor.value = page.nextCursor;
        if (!more) {
            const data = await session.authorized((token) =>
                bookingServicesApi.list(token, props.booking.id, controller.signal),
            );
            if (permitted()) {
                requests.value = data;
                rescheduleTarget.value = undefined;
            }
        }
    });
}
function update(item: BookingServiceRequest) {
    requests.value = requests.value.some((row) => row.id === item.id)
        ? requests.value.map((row) => (row.id === item.id ? item : row))
        : [item, ...requests.value];
}
function create() {
    const option = service.value;
    if (!option || form.date < earliestServiceDate.value || form.date > props.booking.checkOut)
        return;
    const input = {
        serviceId: option.id,
        quantity: form.quantity,
        serviceDate: form.date,
        expectedUnitPriceVnd: option.priceVnd,
        expectedUnit: option.unit,
    };
    const signature = JSON.stringify(input);
    if (pending?.signature !== signature)
        pending = { signature, request: { requestId: crypto.randomUUID(), ...input } };
    const { request } = pending;
    return run(async () => {
        const saved = await session.authorized((token) =>
            bookingServicesApi.create(token, props.booking.id, controller.signal, request),
        );
        if (!permitted()) return;
        update(saved);
        pending = undefined;
        form.serviceId = 0;
        form.quantity = 1;
        status.value = 'Service request saved.';
    });
}
function act(row: BookingServiceRequest, action: ServiceAction['action']) {
    const input: ServiceAction =
        action === 'REVERSE_CHARGE'
            ? { action, reason: reversalReason.value.trim() }
            : action === 'RESCHEDULE'
              ? {
                    action,
                    serviceDate: rescheduleDate.value,
                    expectedScheduleVersion: row.scheduleVersion ?? 1,
                }
              : { action };
    return run(async () => {
        const saved = await session.authorized((token) =>
            bookingServicesApi.act(token, props.booking.id, controller.signal, row, input),
        );
        if (!permitted()) return;
        update(saved);
        if (action === 'POST_CHARGE' || action === 'REVERSE_CHARGE') {
            chargeTarget.value = undefined;
            reverseTarget.value = undefined;
            reversalReason.value = '';
            emit('charged');
        }
        if (action === 'RESCHEDULE') {
            rescheduleTarget.value = undefined;
            status.value = 'Service date updated.';
            return;
        }
        status.value =
            action === 'POST_CHARGE'
                ? 'Service charge posted.'
                : action === 'REVERSE_CHARGE'
                  ? 'Service charge reversed.'
                  : `Service marked ${serviceStatusLabel[saved.status].toLowerCase()}.`;
    });
}
onMounted(() => void refresh());
onScopeDispose(() => controller.abort());
</script>

<template>
    <section class="booking-services" aria-label="Reservation services">
        <h3>Service requests</h3>
        <p>
            Post a charge after the service has been fulfilled to add it to the reservation balance.
        </p>
        <form
            v-if="active && minimum <= booking.checkOut"
            class="service-form"
            @submit.prevent="create"
        >
            <label
                >Hotel service
                <select
                    v-model.number="form.serviceId"
                    required
                    :disabled="busy"
                    @change="
                        form.quantity = 1;
                        if (form.date < earliestServiceDate) form.date = earliestServiceDate;
                    "
                >
                    <option disabled :value="0">Choose a service</option>
                    <option v-for="item in options" :key="item.id" :value="item.id">
                        {{ item.name }}
                    </option>
                </select>
            </label>
            <label
                >Service date<input
                    v-model="form.date"
                    type="date"
                    :min="earliestServiceDate"
                    :max="booking.checkOut"
                    required
                    :disabled="busy || earliestServiceDate > booking.checkOut"
            /></label>
            <label
                >Quantity<input
                    v-model.number="form.quantity"
                    type="number"
                    min="1"
                    :max="maxQuantity"
                    step="1"
                    required
                    :disabled="busy || !service || service.unit === 'PER_STAY'"
            /></label>
            <p v-if="service && earliestServiceDate > booking.checkOut" role="status">
                This service needs more advance notice than this stay allows.
            </p>
            <p v-else-if="service?.advanceNoticeDays">
                Available from {{ formatDate(earliestServiceDate) }}.
            </p>
            <p v-if="service">Estimate {{ estimate }} VND</p>
            <div class="service-actions">
                <button
                    type="submit"
                    class="button button-dark"
                    :disabled="busy || !service || earliestServiceDate > booking.checkOut"
                >
                    Add request
                </button>
                <button
                    v-if="cursor !== null"
                    type="button"
                    class="button button-outline"
                    :disabled="busy"
                    @click="refresh(true)"
                >
                    More service options
                </button>
            </div>
        </form>
        <p v-if="error" role="alert">
            {{ error }}
            <button type="button" class="button button-outline" :disabled="busy" @click="refresh()">
                Refresh services
            </button>
        </p>
        <p v-if="status" role="status">{{ status }}</p>
        <p v-if="busy" role="status">Working on service requests?</p>
        <p v-if="!busy && !error && !requests.length">No service requests.</p>
        <ul v-if="requests.length" class="service-requests">
            <li v-for="row in requests" :key="row.id">
                <strong>{{ row.name }}</strong>
                <p>
                    {{ formatDate(row.serviceDate) }} ? Qty {{ row.quantity }} ?
                    {{ formatVnd(BigInt(row.estimatedTotalVnd)) }} VND ?
                    {{ serviceStatusLabel[row.status] }}
                    <span v-if="row.reversedAt"> - Charge reversed</span>
                    <span v-else-if="row.chargedAt"> - Charge posted</span>
                </p>
                <p v-if="row.originalServiceDate && row.originalServiceDate !== row.serviceDate">
                    Originally requested for {{ formatDate(row.originalServiceDate, true) }}.
                </p>
                <form
                    v-if="
                        active &&
                        rescheduleTarget === row.id &&
                        (row.status === 'REQUESTED' || row.status === 'SCHEDULED')
                    "
                    class="service-form"
                    @submit.prevent="act(row, 'RESCHEDULE')"
                >
                    <label>
                        New service date
                        <input
                            v-model="rescheduleDate"
                            type="date"
                            :min="minimum"
                            :max="booking.checkOut"
                            :disabled="busy"
                            required
                        />
                    </label>
                    <div class="service-actions">
                        <button
                            type="submit"
                            class="button button-dark"
                            :disabled="
                                busy || !rescheduleDate || rescheduleDate === row.serviceDate
                            "
                        >
                            Save date
                        </button>
                        <button
                            type="button"
                            class="button button-outline"
                            :disabled="busy"
                            @click="rescheduleTarget = undefined"
                        >
                            Cancel
                        </button>
                    </div>
                </form>
                <p v-if="row.reversalReason">Reversal reason: {{ row.reversalReason }}</p>
                <form
                    v-if="
                        session.state.staff?.role === 'ADMIN' &&
                        reverseTarget === row.id &&
                        !row.reversedAt
                    "
                    class="service-form"
                    @submit.prevent="act(row, 'REVERSE_CHARGE')"
                >
                    <p>
                        Remove {{ formatVnd(BigInt(row.estimatedTotalVnd)) }} VND from the balance.
                        Any payment remains recorded.
                    </p>
                    <label>
                        Reversal reason
                        <input v-model="reversalReason" required maxlength="300" :disabled="busy" />
                    </label>
                    <div class="service-actions">
                        <button
                            type="submit"
                            class="button button-dark"
                            :disabled="busy || !reversalReason.trim()"
                        >
                            Confirm reversal
                        </button>
                        <button
                            type="button"
                            class="button button-outline"
                            :disabled="busy"
                            @click="reverseTarget = undefined"
                        >
                            Cancel
                        </button>
                    </div>
                </form>
                <div class="service-actions">
                    <button
                        v-if="
                            session.state.staff?.role === 'ADMIN' &&
                            row.chargedAt &&
                            !row.reversedAt &&
                            reverseTarget !== row.id
                        "
                        type="button"
                        class="button button-outline"
                        :disabled="busy"
                        @click="
                            reverseTarget = row.id;
                            reversalReason = '';
                        "
                    >
                        Reverse charge
                    </button>
                    <template
                        v-if="
                            row.status === 'FULFILLED' &&
                            !row.chargedAt &&
                            row.unitPriceVnd > 0 &&
                            (active || booking.status === 'CHECKED_OUT')
                        "
                    >
                        <template v-if="chargeTarget === row.id">
                            <span
                                >Add {{ formatVnd(BigInt(row.estimatedTotalVnd)) }} VND to the
                                reservation balance?</span
                            >
                            <button
                                type="button"
                                class="button button-dark"
                                :disabled="busy"
                                @click="act(row, 'POST_CHARGE')"
                            >
                                Confirm charge
                            </button>
                            <button
                                type="button"
                                class="button button-outline"
                                :disabled="busy"
                                @click="chargeTarget = undefined"
                            >
                                Keep as estimate
                            </button>
                        </template>
                        <button
                            v-else
                            type="button"
                            class="button button-outline"
                            :disabled="busy"
                            @click="chargeTarget = row.id"
                        >
                            Post charge
                        </button>
                    </template>
                    <button
                        v-if="
                            active &&
                            row.status === 'REQUESTED' &&
                            row.serviceDate >= today &&
                            row.serviceDate >= booking.checkIn &&
                            row.serviceDate <= booking.checkOut
                        "
                        type="button"
                        class="button button-outline"
                        :disabled="busy"
                        @click="act(row, 'SCHEDULE')"
                    >
                        Schedule
                    </button>
                    <button
                        v-if="
                            active &&
                            row.status === 'SCHEDULED' &&
                            row.serviceDate <= today &&
                            row.serviceDate >= booking.checkIn &&
                            row.serviceDate <= booking.checkOut
                        "
                        type="button"
                        class="button button-dark"
                        :disabled="busy"
                        @click="act(row, 'FULFILL')"
                    >
                        Mark fulfilled
                    </button>
                    <button
                        v-if="
                            active &&
                            minimum <= booking.checkOut &&
                            rescheduleTarget !== row.id &&
                            (row.status === 'REQUESTED' || row.status === 'SCHEDULED')
                        "
                        type="button"
                        class="button button-outline"
                        :disabled="busy"
                        @click="
                            rescheduleTarget = row.id;
                            rescheduleDate = row.serviceDate;
                        "
                    >
                        Reschedule
                    </button>
                    <button
                        v-if="row.status === 'REQUESTED' || row.status === 'SCHEDULED'"
                        type="button"
                        class="button button-outline"
                        :disabled="busy"
                        @click="act(row, 'CANCEL')"
                    >
                        Cancel request
                    </button>
                </div>
            </li>
        </ul>
    </section>
</template>

<style scoped>
.service-form,
.service-requests {
    margin-block: 1rem;
}
.service-form {
    display: grid;
    gap: 0.75rem;
}
.service-form label {
    display: grid;
    gap: 0.3rem;
}
.service-form :is(select, input) {
    padding: 0.65rem;
    border: 1px solid #9aa397;
    background: white;
    max-width: 100%;
}
.service-requests {
    list-style: none;
    padding: 0;
}
.service-requests li {
    border-top: 1px solid #d7ddd4;
    padding-block: 0.75rem;
    overflow-wrap: anywhere;
}
.service-actions {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    margin-top: 0.45rem;
}
</style>
