<script setup lang="ts">
import { computed, onMounted, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { PhysicalRoomError, physicalRoomsApi } from '../../services/physical-rooms';
import { StaffApiError } from '../../services/staff-api';
import { useStaffSession } from '../../stores/staff-session';

const session = useStaffSession();
type TimelinePage = Awaited<ReturnType<typeof physicalRoomsApi.timeline>>;
const page = ref<TimelinePage | null>(null);
const start = ref('');
const loading = ref(false);
const error = ref('');
const controller = new AbortController();
const maintenanceRoomId = ref<number | null>(null);
const selectedRoom = computed(() =>
    page.value?.data.find((room) => room.id === maintenanceRoomId.value),
);
const maintenance = reactive({ startDate: '', endDate: '', reason: '' });
const saving = ref(false);
const confirmCancel = ref('');
const maintenanceError = ref('');
const maintenanceSuccess = ref('');
const conflict = ref<PhysicalRoomError['booking']>();
const busy = computed(() => loading.value || saving.value);
const actorId = session.state.staff?.id;
const actorRole = session.state.staff?.role;
watch(
    () => [session.state.status, session.state.staff?.id, session.state.staff?.role],
    ([status, id, role]) => {
        if (
            status === 'anonymous' ||
            status === 'uncertain' ||
            (status === 'authenticated' && (id !== actorId || role !== actorRole))
        ) {
            controller.abort();
            page.value = null;
            maintenanceRoomId.value = null;
            conflict.value = undefined;
            maintenanceError.value = '';
            maintenanceSuccess.value = '';
            error.value = 'Sign in again to view the room timeline.';
        }
    },
);
const dateFormat = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
});

async function load(date: string, more = false) {
    if (busy.value || controller.signal.aborted) return;
    loading.value = true;
    error.value = '';
    try {
        const result = await session.authorized((token) =>
            physicalRoomsApi.timeline(
                token,
                date,
                more ? (page.value?.nextCursor ?? null) : null,
                controller.signal,
            ),
        );
        if (controller.signal.aborted) return;
        if (more && page.value) result.data = [...page.value.data, ...result.data];
        page.value = result;
        if (maintenanceRoomId.value !== null && !selectedRoom.value) selectMaintenanceRoom(null);
        start.value = result.dates[0];
    } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof StaffApiError && [401, 403].includes(failure.status))
            page.value = null;
        error.value =
            failure instanceof Error ? failure.message : 'Could not load the room timeline.';
    } finally {
        loading.value = false;
    }
}
function selectMaintenanceRoom(id: number | null) {
    maintenanceRoomId.value = id;
    maintenanceError.value = '';
    maintenanceSuccess.value = '';
    conflict.value = undefined;
    confirmCancel.value = '';
}

async function saveMaintenance(blockId?: string) {
    const room = selectedRoom.value;
    if (!room || busy.value || controller.signal.aborted) return;
    saving.value = true;
    maintenanceError.value = '';
    maintenanceSuccess.value = '';
    conflict.value = undefined;
    try {
        if (blockId) {
            await session.authorized((token) =>
                physicalRoomsApi.cancelMaintenance(token, room.id, blockId, controller.signal),
            );
            if (controller.signal.aborted) return;
            room.maintenance = room.maintenance.filter((block) => block.id !== blockId);
            confirmCancel.value = '';
            maintenanceSuccess.value = 'Maintenance block cancelled.';
        } else {
            const input = { ...maintenance };
            const block = await session.authorized((token) =>
                physicalRoomsApi.scheduleMaintenance(token, room.id, input, controller.signal),
            );
            if (controller.signal.aborted) return;
            const dates = page.value?.dates ?? [];
            if (dates.some((date) => block.startDate <= date && date < block.endDate)) {
                room.maintenance.push(block);
                room.maintenance.sort((a, b) => a.startDate.localeCompare(b.startDate));
            }
            maintenance.reason = '';
            maintenanceSuccess.value =
                'Maintenance scheduled from ' +
                block.startDate +
                '. Room reopens on ' +
                block.endDate +
                '.';
        }
    } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof PhysicalRoomError) conflict.value = failure.booking;
        maintenanceError.value =
            failure instanceof Error ? failure.message : 'Could not save the maintenance block.';
    } finally {
        saving.value = false;
    }
}

function moveWeek(days: number) {
    const first = page.value?.dates[0];
    if (!first) return;
    const date = new Date(first + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + days);
    const next = date.toISOString().slice(0, 10);
    if (next >= '0001-01-01' && next <= '9999-12-24') void load(next);
}
function label(day: string) {
    return dateFormat.format(new Date(day + 'T00:00:00Z'));
}
onMounted(() => void load(''));
onScopeDispose(() => controller.abort());
</script>

<template>
    <StaffShell>
        <main id="main-content" class="staff-catalogue page-width">
            <h1>Room timeline</h1>
            <p>
                Maintenance reduces the room type’s sellable stock for each blocked night.
                Cancelling the block reopens the remaining nights for sale, subject to other
                inventory limits.
            </p>
            <form class="timeline-tools" @submit.prevent="load(start)">
                <label for="timeline-start">Week starting</label>
                <input
                    id="timeline-start"
                    v-model="start"
                    type="date"
                    min="0001-01-01"
                    max="9999-12-24"
                    required
                    :disabled="busy"
                />
                <button type="submit" class="button button-dark" :disabled="busy">Show week</button>
                <button
                    type="button"
                    class="button button-outline"
                    :disabled="busy || !page"
                    @click="moveWeek(-7)"
                >
                    Previous week
                </button>
                <button
                    type="button"
                    class="button button-outline"
                    :disabled="busy || !page"
                    @click="moveWeek(7)"
                >
                    Next week
                </button>
            </form>
            <p v-if="loading" role="status">Loading room timeline…</p>
            <p v-if="error" role="alert">
                {{ error }}
                <button v-if="!page" type="button" :disabled="busy" @click="load(start)">
                    Retry
                </button>
            </p>
            <template v-if="page">
                <section
                    v-if="page.data.length"
                    class="maintenance-panel"
                    aria-labelledby="maintenance-heading"
                >
                    <h2 id="maintenance-heading">Room maintenance</h2>
                    <label class="maintenance-field">
                        Physical room
                        <select
                            v-model="maintenanceRoomId"
                            :disabled="busy"
                            @change="selectMaintenanceRoom(maintenanceRoomId)"
                        >
                            <option :value="null">Choose a room</option>
                            <option v-for="room in page.data" :key="room.id" :value="room.id">
                                {{ room.number }} · {{ room.roomType.name
                                }}{{ room.isActive ? '' : ' · Inactive' }}
                            </option>
                        </select>
                    </label>
                    <template v-if="selectedRoom">
                        <form
                            v-if="selectedRoom.isActive"
                            class="maintenance-form"
                            @submit.prevent="saveMaintenance()"
                        >
                            <label class="maintenance-field">
                                First blocked night
                                <input
                                    v-model="maintenance.startDate"
                                    type="date"
                                    required
                                    :disabled="busy"
                                />
                            </label>
                            <label class="maintenance-field">
                                Reopens on
                                <input
                                    v-model="maintenance.endDate"
                                    type="date"
                                    :min="maintenance.startDate"
                                    required
                                    :disabled="busy"
                                />
                            </label>
                            <label class="maintenance-field">
                                Reason
                                <input
                                    v-model="maintenance.reason"
                                    maxlength="200"
                                    required
                                    :disabled="busy"
                                />
                            </label>
                            <button type="submit" class="button button-dark" :disabled="busy">
                                Block room
                            </button>
                        </form>
                        <ul
                            v-if="selectedRoom.maintenance.length"
                            class="maintenance-list"
                            aria-label="Maintenance blocks this week"
                        >
                            <li v-for="block in selectedRoom.maintenance" :key="block.id">
                                <div>
                                    <strong>{{ block.reason }}</strong><br />{{ block.startDate }} ·
                                    Reopens {{ block.endDate }}
                                </div>
                                <button
                                    v-if="confirmCancel !== block.id"
                                    type="button"
                                    class="button button-outline"
                                    :disabled="busy"
                                    @click="confirmCancel = block.id"
                                >
                                    Cancel block
                                </button>
                                <template v-else>
                                    <button
                                        type="button"
                                        class="button button-outline"
                                        :disabled="busy"
                                        @click="saveMaintenance(block.id)"
                                    >
                                        Confirm cancellation
                                    </button>
                                    <button
                                        type="button"
                                        class="text-link"
                                        :disabled="busy"
                                        @click="confirmCancel = ''"
                                    >
                                        Keep block
                                    </button>
                                </template>
                            </li>
                        </ul>
                    </template>
                    <p v-if="maintenanceSuccess" role="status">{{ maintenanceSuccess }}</p>
                    <div v-if="maintenanceError" class="form-error" role="alert">
                        <p>{{ maintenanceError }}</p>
                        <RouterLink
                            v-if="conflict"
                            class="text-link"
                            :to="{
                                name: 'staff-bookings',
                                query: {
                                    reference: conflict.reference,
                                    arrivalFrom: conflict.checkIn,
                                    arrivalTo: conflict.checkOut,
                                },
                            }"
                            >Open {{ conflict.reference }} · Room
                            {{ conflict.roomPosition }}</RouterLink
                        >
                    </div>
                </section>
                <p v-if="!page.data.length">No physical rooms have been added.</p>
                <div
                    v-else
                    class="timeline-scroll"
                    tabindex="0"
                    role="region"
                    aria-label="Weekly room assignments and maintenance"
                >
                    <table>
                        <caption>
                            {{
                                label(page.dates[0])
                            }}
                            to
                            {{
                                label(page.dates[6])
                            }}
                            · hotel local dates
                        </caption>
                        <thead>
                            <tr>
                                <th scope="col">Room</th>
                                <th v-for="date in page.dates" :key="date" scope="col">
                                    {{ label(date) }}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="room in page.data" :key="room.id">
                                <th scope="row">
                                    {{ room.number }} <small>{{ room.roomType.name }}</small>
                                    <small v-if="!room.isActive">Inactive</small>
                                </th>
                                <td v-for="date in page.dates" :key="date">
                                    <template
                                        v-for="assignment in room.assignments.filter(
                                            (item) => item.date === date,
                                        )"
                                        :key="assignment.reference"
                                    >
                                        <RouterLink
                                            class="timeline-assignment"
                                            :aria-label="'Find reservation ' + assignment.reference"
                                            :to="{
                                                name: 'staff-bookings',
                                                query: {
                                                    reference: assignment.reference,
                                                    arrivalFrom: assignment.checkIn,
                                                    arrivalTo: assignment.checkOut,
                                                },
                                            }"
                                            >Assigned</RouterLink
                                        >
                                    </template>
                                    <span
                                        v-for="block in room.maintenance.filter(
                                            (item) => item.startDate <= date && date < item.endDate,
                                        )"
                                        :key="block.id"
                                        class="timeline-maintenance"
                                        :title="block.reason"
                                        >Maintenance</span
                                    >
                                    <span
                                        v-if="
                                            !room.assignments.some((item) => item.date === date) &&
                                            !room.maintenance.some(
                                                (item) =>
                                                    item.startDate <= date && date < item.endDate,
                                            )
                                        "
                                        class="timeline-empty"
                                        aria-label="No assignment"
                                        >—</span
                                    >
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                <button
                    v-if="page.nextCursor !== null"
                    type="button"
                    class="button button-outline timeline-more"
                    :disabled="busy"
                    @click="load(page.dates[0], true)"
                >
                    Load more rooms
                </button>
            </template>
        </main>
    </StaffShell>
</template>

<style scoped>
.timeline-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
    margin: 1.5rem 0;
}
.timeline-tools input {
    padding: 0.65rem;
    border: 1px solid #9aa397;
    border-radius: 0.25rem;
    background: white;
}
.maintenance-panel {
    padding: 1rem;
    margin: 1rem 0;
    border: 1px solid #d7ddd4;
    border-radius: 0.4rem;
    background: #fff;
}
.maintenance-form,
.maintenance-list li {
    display: flex;
    align-items: end;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-top: 0.75rem;
}
.maintenance-field {
    display: grid;
    gap: 0.3rem;
}
.maintenance-field :is(input, select) {
    width: 100%;
    padding: 0.5rem;
    border: 1px solid #829182;
    border-radius: 0.25rem;
    background: #fff;
}
.maintenance-list li {
    border-top: 1px solid #d7ddd4;
    padding-top: 0.75rem;
    justify-content: space-between;
    align-items: center;
}
.timeline-maintenance {
    display: inline-block;
    padding: 0.35rem 0.55rem;
    border-radius: 0.3rem;
    background: #f7e8d5;
    color: #563819;
}
.timeline-scroll {
    max-width: 100%;
    overflow-x: auto;
}
table {
    width: 100%;
    min-width: 49rem;
    border-collapse: separate;
    border-spacing: 0;
    background: #fff;
}
caption {
    text-align: left;
    padding: 0.75rem;
}
th,
td {
    border-bottom: 1px solid #d7ddd4;
    padding: 0.65rem;
    text-align: left;
}
thead th {
    background: #e9eee7;
    white-space: nowrap;
}
th:first-child {
    position: sticky;
    left: 0;
    min-width: 9rem;
    background: #f1f4ef;
    box-shadow: 1px 0 #d7ddd4;
}
th small {
    display: block;
    font-weight: normal;
}
.timeline-assignment {
    display: inline-block;
    padding: 0.35rem 0.55rem;
    border-radius: 0.3rem;
    background: #e0ebe2;
    color: #234531;
}
.timeline-empty {
    color: #5e695f;
}
.timeline-more {
    margin-top: 1rem;
}
</style>
