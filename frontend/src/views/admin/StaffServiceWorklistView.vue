<script setup lang="ts">
import { onMounted, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { bookingStatusLabel } from '../../services/booking-status';
import { serviceDepartmentLabels } from '../../services/hotel-services';
import {
    bookingServicesApi,
    serviceStatusLabel,
    type ServiceDepartmentFilter,
    type ServiceWorklistFilter,
    type ServiceWorklistItem,
} from '../../services/booking-services';
import { useStaffSession } from '../../stores/staff-session';
import { formatDate, hotelToday } from '../../utils/stay';

const session = useStaffSession();
const actorId = session.state.staff?.id;
const controller = new AbortController();
const form = reactive<{
    date: string;
    status: ServiceWorklistFilter;
    department: ServiceDepartmentFilter;
    reference: string;
}>({
    date: hotelToday(),
    status: 'OPEN',
    department: '',
    reference: '',
});
const applied = ref<typeof form>();
const rows = ref<ServiceWorklistItem[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(false);
const error = ref('');

function permitted() {
    return (
        !controller.signal.aborted && session.authenticated && session.state.staff?.id === actorId
    );
}
watch(
    () => [session.state.status, session.state.staff?.id],
    ([status, id]) => {
        if (
            status === 'anonymous' ||
            status === 'uncertain' ||
            (status === 'authenticated' && id !== actorId)
        ) {
            controller.abort();
            rows.value = [];
            cursor.value = null;
            applied.value = undefined;
            error.value = 'Sign in again to view service requests.';
        }
    },
);
async function load(more = false) {
    const filters = more
        ? applied.value
        : { ...form, reference: form.reference.trim().toUpperCase() };
    if (loading.value || !permitted() || !filters || (more && !cursor.value)) return;
    loading.value = true;
    error.value = '';
    try {
        const page = await session.authorized((token) =>
            bookingServicesApi.worklist(
                token,
                { ...filters, cursor: more ? cursor.value : null },
                controller.signal,
            ),
        );
        if (!permitted()) return;
        rows.value = more ? [...rows.value, ...page.items] : page.items;
        cursor.value = page.nextCursor;
        applied.value = filters;
    } catch (failure) {
        if (!controller.signal.aborted)
            error.value =
                failure instanceof Error ? failure.message : 'Could not load service requests.';
    } finally {
        loading.value = false;
    }
}
onMounted(() => void load());
onScopeDispose(() => controller.abort());
</script>

<template>
    <StaffShell>
        <main id="main-content" class="page-width staff-catalogue">
            <header class="catalogue-heading">
                <div>
                    <h1>Service requests</h1>
                    <p>Review requests across reservations by hotel service date.</p>
                </div>
            </header>
            <form class="worklist-filters" @submit.prevent="load()">
                <label
                    >Service date<input
                        v-model="form.date"
                        type="date"
                        required
                        :disabled="loading"
                /></label>
                <label
                    >Status
                    <select v-model="form.status" :disabled="loading">
                        <option value="OPEN">Open requests</option>
                        <option value="ALL">All statuses</option>
                        <option value="REQUESTED">Requested</option>
                        <option value="SCHEDULED">Scheduled</option>
                        <option value="FULFILLED">Fulfilled</option>
                        <option value="CANCELLED">Cancelled</option>
                    </select>
                </label>
                <label>
                    Department
                    <select v-model="form.department" :disabled="loading">
                        <option value="">All departments</option>
                        <option value="UNASSIGNED">Unassigned</option>
                        <option
                            v-for="(label, code) in serviceDepartmentLabels"
                            :key="code"
                            :value="code"
                        >
                            {{ label }}
                        </option>
                    </select>
                </label>
                <label>
                    Booking reference
                    <input
                        v-model="form.reference"
                        maxlength="26"
                        pattern="[Hh]-[0-9a-fA-F]{24}"
                        placeholder="H-…"
                        spellcheck="false"
                        :disabled="loading"
                    />
                </label>
                <button type="submit" class="button button-dark" :disabled="loading">
                    Apply filters
                </button>
            </form>
            <p v-if="loading" role="status">Loading service requests...</p>
            <p v-if="error" role="alert">{{ error }}</p>
            <template v-if="applied">
                <p class="worklist-summary">
                    {{ formatDate(applied.date, true) }} ?
                    {{
                        applied.status === 'OPEN'
                            ? 'Open requests'
                            : applied.status === 'ALL'
                              ? 'All statuses'
                              : serviceStatusLabel[applied.status]
                    }}
                    <template v-if="applied.department">
                        &#183;
                        {{
                            applied.department === 'UNASSIGNED'
                                ? 'Unassigned'
                                : serviceDepartmentLabels[applied.department]
                        }}
                    </template>
                    <template v-if="applied.reference">&#183; {{ applied.reference }}</template>
                </p>
                <p v-if="!rows.length && !loading">No service requests match these filters.</p>
            </template>
            <div
                v-if="rows.length"
                class="worklist-table"
                role="region"
                aria-label="Daily service requests"
                tabindex="0"
            >
                <table>
                    <caption class="sr-only">
                        Service requests for the selected hotel date
                    </caption>
                    <thead>
                        <tr>
                            <th scope="col">Service</th>
                            <th scope="col">Quantity</th>
                            <th scope="col">Request status</th>
                            <th scope="col">Reservation</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in rows" :key="row.id">
                            <th scope="row">
                                {{ row.name }}
                                <small>{{
                                    row.department
                                        ? serviceDepartmentLabels[row.department]
                                        : 'Unassigned'
                                }}</small>
                            </th>
                            <td>{{ row.quantity }}</td>
                            <td>{{ serviceStatusLabel[row.status] }}</td>
                            <td>
                                <RouterLink
                                    class="text-link"
                                    :to="{
                                        name: 'staff-bookings',
                                        query: {
                                            reference: row.booking.reference,
                                            arrivalFrom: row.booking.checkIn,
                                            arrivalTo: row.booking.checkOut,
                                            section: 'services',
                                        },
                                    }"
                                    >{{ row.booking.reference }}</RouterLink
                                >
                                <small>{{ bookingStatusLabel(row.booking.status) }}</small>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <button
                v-if="cursor"
                type="button"
                class="button button-outline worklist-more"
                :disabled="loading"
                @click="load(true)"
            >
                Load more requests
            </button>
        </main>
    </StaffShell>
</template>

<style scoped>
.worklist-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 0.75rem;
}
.worklist-filters label {
    display: grid;
    gap: 0.3rem;
}
.worklist-filters :is(input, select) {
    padding: 0.65rem;
    border: 1px solid #9aa397;
    background: white;
}
.worklist-summary {
    margin-block: 1rem;
}
.worklist-table {
    overflow-x: auto;
}
.worklist-table table {
    width: 100%;
    border-collapse: collapse;
    background: white;
}
.worklist-table th,
.worklist-table td {
    padding: 0.7rem;
    text-align: left;
    border-bottom: 1px solid #d7ddd4;
}
.worklist-table thead {
    background: #e9eee7;
}
.worklist-table small {
    display: block;
}
.worklist-more {
    margin-top: 1rem;
}
</style>
