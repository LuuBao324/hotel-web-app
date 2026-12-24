<script setup lang="ts">
import DatePicker from '../../components/ui/DatePicker.vue';
import { computed, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { useStaffSession } from '../../stores/staff-session';
import { staffCalendarApi, type RoomCalendar } from '../../services/staff-calendar';
import { RoomTypeApiError } from '../../services/staff-room-types';
import { formatVnd } from '../../utils/stay';

const route = useRoute();
const router = useRouter();
const session = useStaffSession();
const pageStaffId = session.state.staff?.id;
const id = Number(route.params.id);
const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
}).format(new Date());
const tomorrow = new Date(`${today}T00:00:00Z`);
tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
const range = reactive({ start: today, end: tomorrow.toISOString().slice(0, 10) });
const form = reactive({ pricePerNight: 0, allotment: 0, blocked: 0, stopSell: false });
const calendar = ref<RoomCalendar | null>(null);
const busy = ref(false);
const error = ref('');
const success = ref('');
const reloadRequired = ref(false);
const permitted = computed(
    () => session.state.staff?.id === pageStaffId && session.state.staff?.role === 'ADMIN',
);
const rangeMatches = computed(
    () => calendar.value?.start === range.start && calendar.value?.end === range.end,
);
let alive = true;
onScopeDispose(() => {
    alive = false;
});
watch(
    () => [session.authenticated, session.state.staff?.id, session.state.staff?.role],
    () => {
        if (!session.authenticated || !permitted.value) {
            calendar.value = null;
            void router.replace({ name: session.authenticated ? 'staff-home' : 'staff-login' });
        }
    },
);
function failure(value: unknown, saving: boolean): void {
    error.value = value instanceof Error ? value.message : 'The calendar could not be loaded.';
    if (saving) reloadRequired.value = true;
    if (value instanceof RoomTypeApiError && value.status === 403) {
        calendar.value = null;
        void router.replace({ name: 'staff-home' });
    }
}
async function load(): Promise<void> {
    if (busy.value || session.busy || !permitted.value) return;
    busy.value = true;
    error.value = '';
    success.value = '';
    const selected = { ...range };
    try {
        const result = await session.authorized((token) =>
            staffCalendarApi.read(token, id, selected.start, selected.end),
        );
        if (!alive || !permitted.value) return;
        calendar.value = result;
        reloadRequired.value = false;
        const first = result.days[0];
        Object.assign(form, {
            pricePerNight: first?.pricePerNight ?? 0,
            allotment: first?.allotment ?? 0,
            blocked: first?.blocked ?? 0,
            stopSell: first?.stopSell ?? false,
        });
    } catch (value) {
        if (alive) failure(value, false);
    } finally {
        if (alive) busy.value = false;
    }
}
async function save(): Promise<void> {
    const current = calendar.value;
    if (
        !current ||
        !rangeMatches.value ||
        busy.value ||
        session.busy ||
        reloadRequired.value ||
        !permitted.value
    )
        return;
    if (
        ![form.pricePerNight, form.allotment, form.blocked].every(
            (value) => Number.isSafeInteger(value) && value >= 0,
        ) ||
        form.blocked > form.allotment
    ) {
        error.value = 'Use whole non-negative values. Blocked rooms cannot exceed total rooms.';
        return;
    }
    busy.value = true;
    error.value = '';
    success.value = '';
    try {
        const saved = await session.authorized((token) =>
            staffCalendarApi.update(token, id, {
                ...form,
                start: current.start,
                end: current.end,
                expectedVersion: current.room.version,
            }),
        );
        if (!alive || !permitted.value) return;
        calendar.value = saved;
        success.value = `Saved ${saved.days.length} hotel night(s). Existing booking prices are unchanged.`;
    } catch (value) {
        if (alive) failure(value, true);
    } finally {
        if (alive) busy.value = false;
    }
}
void load();
</script>

<template>
    <StaffShell>
        <main id="main-content" class="page-width calendar-workspace">
            <RouterLink class="text-link" :to="{ name: 'staff-room-types' }"
                >← Room catalogue</RouterLink
            >
            <p class="eyebrow">THE NIGHTS AHEAD</p>
            <h1>{{ calendar?.room.name ?? 'Room calendar' }}</h1>
            <p class="staff-intro">
                Set nightly prices and the rooms available to sell. All dates follow hotel time in
                Vietnam.
            </p>
            <div v-if="error" class="form-error" role="alert">{{ error }}</div>
            <p v-if="success" class="staff-success" role="status">{{ success }}</p>
            <template v-if="permitted && !session.busy">
                <form class="calendar-range" @submit.prevent="load">
                    <fieldset :disabled="busy">
                        <div class="guest-fields">
                            <DatePicker
                                class="staff-date-range"
                                v-model:start="range.start"
                                v-model:end="range.end"
                                label="Rates calendar"
                                start-label="First night"
                                end-label="End date (excluded)"
                                :max-days="31"
                            />
                        </div>
                        <button class="button button-dark" type="submit">
                            {{ busy ? 'Working…' : 'Load calendar' }}
                        </button>
                    </fieldset>
                </form>
                <div v-if="calendar" class="calendar-layout">
                    <section class="calendar-table-panel" aria-label="Nightly rates and inventory">
                        <h2>{{ calendar.start }} → {{ calendar.end }}</h2>
                        <p>
                            Missing values mean the night is not configured. Booked rooms are
                            calculated from active allocations.
                        </p>
                        <div
                            class="calendar-table-scroll"
                            tabindex="0"
                            aria-label="Scroll nightly calendar"
                        >
                            <table class="calendar-table">
                                <caption class="visually-hidden">
                                    Nightly rates and sales inventory for
                                    {{
                                        calendar.room.name
                                    }}; end date excluded.
                                </caption>
                                <thead>
                                    <tr>
                                        <th scope="col">Night</th>
                                        <th scope="col">Rate / VND</th>
                                        <th scope="col">Total</th>
                                        <th scope="col">Manual blocks</th>
                                        <th scope="col">Maintenance</th>
                                        <th scope="col">Booked</th>
                                        <th scope="col">Available</th>
                                        <th scope="col">Sales</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr v-for="day in calendar.days" :key="day.date">
                                        <th scope="row">{{ day.date }}</th>
                                        <td>
                                            {{
                                                day.pricePerNight === null
                                                    ? '—'
                                                    : formatVnd(day.pricePerNight)
                                            }}
                                        </td>
                                        <td>{{ day.allotment ?? '—' }}</td>
                                        <td>{{ day.blocked ?? '—' }}</td>
                                        <td>{{ day.maintenanceBlocked }}</td>
                                        <td>{{ day.booked }}</td>
                                        <td>{{ day.available }}</td>
                                        <td>
                                            {{
                                                day.stopSell === null
                                                    ? 'Unset'
                                                    : day.stopSell
                                                      ? 'Closed'
                                                      : 'Open'
                                            }}
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </section>
                    <section class="catalogue-editor" aria-labelledby="calendar-editor-title">
                        <p class="eyebrow">APPLY TO THE LOADED RANGE</p>
                        <h2 id="calendar-editor-title">Plan these nights.</h2>
                        <p>
                            These values replace every night in the loaded range (maximum 31). Load
                            one night to edit it individually. The form starts with the first
                            night's values.
                        </p>
                        <form @submit.prevent="save">
                            <fieldset :disabled="busy || reloadRequired || !rangeMatches">
                                <div class="guest-fields">
                                    <label
                                        >Nightly price (VND)<input
                                            v-model.number="form.pricePerNight"
                                            type="number"
                                            required
                                            min="0"
                                            max="2147483647"
                                            step="1"
                                    /></label>
                                    <label
                                        >Total rooms<input
                                            v-model.number="form.allotment"
                                            type="number"
                                            required
                                            min="0"
                                            max="10000"
                                            step="1"
                                    /></label>
                                    <label
                                        >Manually blocked rooms<input
                                            v-model.number="form.blocked"
                                            type="number"
                                            required
                                            min="0"
                                            :max="form.allotment"
                                            step="1"
                                    /></label>
                                    <label class="calendar-checkbox"
                                        ><input v-model="form.stopSell" type="checkbox" /> Stop
                                        selling these nights</label
                                    >
                                </div>
                                <p class="checkout-note">
                                    Available = total − manual blocks − maintenance − booked.
                                    Schedule maintenance in Room timeline.
                                </p>
                                <button class="button button-dark" type="submit">
                                    Apply to {{ calendar.days.length }} night(s)
                                </button>
                            </fieldset>
                        </form>
                        <p v-if="reloadRequired || !rangeMatches" role="status">
                            Reload the calendar before applying another change. Reloading replaces
                            the form with the first night's current values.
                        </p>
                    </section>
                </div>
            </template>
        </main>
    </StaffShell>
</template>
