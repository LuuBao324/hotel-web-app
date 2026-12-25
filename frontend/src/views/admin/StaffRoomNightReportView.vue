<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import StaffShell from '../../components/layout/StaffShell.vue';
import StaffIcon from '../../components/ui/StaffIcon.vue';
import { useStaffSession } from '../../stores/staff-session';
import {
    getRoomNightReport,
    roomNightCsv,
    type RoomNightReport,
} from '../../services/staff-room-night-report';
import { addDays, formatDate, hotelToday } from '../../utils/stay';

const session = useStaffSession();
const actorId = session.state.staff?.id;
const permitted = computed(() => session.authenticated && session.state.staff?.id === actorId);
const start = ref(hotelToday());
const end = ref(addDays(start.value, 7));
const report = ref<RoomNightReport>();
const busy = ref(false);
const error = ref('');
const controller = new AbortController();
const totals = computed(() =>
    report.value?.days.reduce(
        (sum, day) => ({
            reserved: sum.reserved + day.reserved,
            held: sum.held + day.held,
            available: sum.available + day.available,
        }),
        { reserved: 0, held: 0, available: 0 },
    ),
);
const hasActivity = computed(() =>
    report.value?.days.some((day) => day.openTypes || day.reserved || day.held),
);
const changed = computed(
    () => report.value && (report.value.start !== start.value || report.value.end !== end.value),
);

watch(permitted, (allowed) => {
    if (allowed) return;
    controller.abort();
    report.value = undefined;
    error.value = 'Sign in again to view the report.';
});
onScopeDispose(() => controller.abort());

async function load() {
    if (busy.value || !permitted.value || controller.signal.aborted) return;
    const from = start.value;
    const to = end.value;
    busy.value = true;
    error.value = '';
    try {
        const result = await session.authorized((token) =>
            getRoomNightReport(token, from, to, controller.signal),
        );
        if (permitted.value && !controller.signal.aborted) report.value = result;
    } catch (failure) {
        if (!controller.signal.aborted)
            error.value =
                failure instanceof Error ? failure.message : 'The report could not be loaded.';
    } finally {
        busy.value = false;
    }
}

function exportReport() {
    const result = report.value;
    if (!result || busy.value || changed.value || !permitted.value) return;
    const url = URL.createObjectURL(
        new Blob([roomNightCsv(result)], { type: 'text/csv;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'room-nights-' + result.start + '-to-' + result.end + '.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
void load();
</script>

<template>
    <StaffShell>
        <main id="main-content" class="report page-width">
            <header class="report-title">
                <span class="report-icon"><StaffIcon name="report" /></span>
                <div>
                    <h1>Room-night report</h1>
                    <p>Compare reserved rooms, payment holds and remaining sales by hotel night.</p>
                </div>
            </header>
            <form class="report-controls" @submit.prevent="load">
                <label
                    >First night <input v-model="start" type="date" required :disabled="busy"
                /></label>
                <label
                    >End date (excluded)
                    <input
                        v-model="end"
                        type="date"
                        required
                        :min="start ? addDays(start, 1) : undefined"
                        :max="start ? addDays(start, 31) : undefined"
                        :disabled="busy"
                    />
                </label>
                <button type="submit" class="button button-dark" :disabled="busy || !permitted">
                    <StaffIcon name="report" /> {{ busy ? 'Loading report…' : 'View report' }}
                </button>
            </form>
            <p v-if="busy" role="status">Loading hotel nights…</p>
            <p v-if="error" class="form-error" role="alert">{{ error }}</p>
            <p v-else-if="changed && !busy">Select View report to apply the edited dates.</p>
            <section v-if="report && totals" aria-labelledby="report-results" :aria-busy="busy">
                <header class="report-result">
                    <div>
                        <h2 id="report-results">Daily breakdown</h2>
                        <p>
                            {{ formatDate(report.start) }} –
                            {{ formatDate(addDays(report.end, -1)) }} · Hotel local dates
                        </p>
                    </div>
                    <button
                        class="button button-outline"
                        type="button"
                        :disabled="busy || !!changed"
                        @click="exportReport"
                    >
                        <StaffIcon name="download" /> Export CSV
                    </button>
                </header>
                <dl class="report-metrics">
                    <div>
                        <dt>Reserved room-nights</dt>
                        <dd>{{ totals.reserved }}</dd>
                    </div>
                    <div>
                        <dt>Room-nights on hold</dt>
                        <dd>{{ totals.held }}</dd>
                    </div>
                    <div>
                        <dt>Room-nights for sale</dt>
                        <dd>{{ totals.available }}</dd>
                    </div>
                </dl>
                <p v-if="!hasActivity">
                    No reservations, payment holds or rooms open for sale in this range.
                </p>
                <div
                    v-else
                    class="report-table"
                    role="region"
                    aria-label="Daily room-night totals"
                    tabindex="0"
                >
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">Night</th>
                                <th scope="col">Reserved</th>
                                <th scope="col">Held</th>
                                <th scope="col">Available</th>
                                <th scope="col">Open room types</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="day in report.days" :key="day.date">
                                <th scope="row">
                                    <time :datetime="day.date">{{ formatDate(day.date) }}</time>
                                </th>
                                <td>{{ day.reserved }}</td>
                                <td>{{ day.held }}</td>
                                <td>{{ day.available }}</td>
                                <td>{{ day.openTypes }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </section>
        </main>
    </StaffShell>
</template>

<style scoped>
.report {
    grid-template-columns: minmax(0, 1fr);
    padding-block: clamp(1.5rem, 4vw, 3rem);
    display: grid;
    gap: 1.35rem;
}
.report-title,
.report-result {
    display: flex;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
}
.report-title h1 {
    font-size: clamp(1.8rem, 4vw, 2.85rem);
    line-height: 1.1;
    margin: 0;
}
.report-title p,
.report-result p {
    margin: 0.35rem 0 0;
}
.report-icon {
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    border: 1px solid var(--line);
    border-radius: 0.6rem;
    background: white;
}
.report-controls {
    display: flex;
    flex-wrap: wrap;
    gap: 0.85rem;
    align-items: end;
    padding: 1rem;
    border: 1px solid var(--line);
    border-radius: 0.6rem;
    background: white;
}
.report-controls label {
    display: grid;
    gap: 0.35rem;
    font-size: 0.9rem;
    font-weight: 600;
    flex: 1 1 10rem;
}
.report-controls input {
    min-width: 0;
    width: 100%;
    min-height: 2.8rem;
    border: 1px solid #858e84;
    border-radius: 0.35rem;
    padding: 0.45rem;
    font-size: 1rem;
}
.report button {
    display: inline-flex;
    gap: 0.55rem;
    align-items: center;
    justify-content: center;
    min-height: 2.8rem;
}
.report-result {
    justify-content: space-between;
    margin-bottom: 0.9rem;
}
.report-result h2 {
    margin: 0;
}
.report-metrics {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
    gap: 0.65rem;
    margin: 0 0 1rem;
}
.report-metrics div {
    padding: 0.9rem 1rem;
    border: 1px solid var(--line);
    background: white;
    border-radius: 0.6rem;
}
.report-metrics dd {
    font-size: 1.65rem;
    font-weight: 650;
    margin: 0.2rem 0 0;
}
.report-table {
    max-width: 100%;
    overflow-x: auto;
    border: 1px solid var(--line);
    border-radius: 0.6rem;
    background: white;
}
.report-table:focus-visible {
    outline: 2px solid var(--ink);
    outline-offset: 3px;
}
table {
    border-collapse: collapse;
    width: 100%;
    min-width: 33rem;
    font-variant-numeric: tabular-nums;
}
th,
td {
    padding: 0.7rem 0.85rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
    white-space: nowrap;
}
th:first-child {
    text-align: left;
}
thead {
    background: var(--ink);
    color: white;
}
tbody tr:last-child > * {
    border-bottom: 0;
}
tbody tr:hover {
    background: #f4f5ef;
}
</style>
