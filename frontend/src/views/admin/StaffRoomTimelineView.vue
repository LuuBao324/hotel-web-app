<script setup lang="ts">
import { onMounted, onScopeDispose, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { physicalRoomsApi } from '../../services/physical-rooms';
import { StaffApiError } from '../../services/staff-api';
import { useStaffSession } from '../../stores/staff-session';

const session = useStaffSession();
type TimelinePage = Awaited<ReturnType<typeof physicalRoomsApi.timeline>>;
const page = ref<TimelinePage | null>(null);
const start = ref('');
const loading = ref(false);
const error = ref('');
const controller = new AbortController();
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
            error.value = 'Sign in again to view room assignments.';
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
    if (loading.value || controller.signal.aborted) return;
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
                Physical room assignments by night. Rooms can be sold before a room number is
                assigned.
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
                    :disabled="loading"
                />
                <button type="submit" class="button button-dark" :disabled="loading">
                    Show week
                </button>
                <button
                    type="button"
                    class="button button-outline"
                    :disabled="loading || !page"
                    @click="moveWeek(-7)"
                >
                    Previous week
                </button>
                <button
                    type="button"
                    class="button button-outline"
                    :disabled="loading || !page"
                    @click="moveWeek(7)"
                >
                    Next week
                </button>
            </form>
            <p v-if="loading" role="status">Loading room assignments…</p>
            <p v-if="error" role="alert">
                {{ error }}
                <button v-if="!page" type="button" :disabled="loading" @click="load(start)">
                    Retry
                </button>
            </p>
            <template v-if="page">
                <p v-if="!page.data.length">No physical rooms have been added.</p>
                <div
                    v-else
                    class="timeline-scroll"
                    tabindex="0"
                    role="region"
                    aria-label="Weekly room assignments"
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
                                        v-if="!room.assignments.some((item) => item.date === date)"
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
                    :disabled="loading"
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
