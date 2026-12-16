<script setup lang="ts">
import DatePicker from '../../components/ui/DatePicker.vue';
import { computed, onScopeDispose, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import StaffChangePassword from '../../components/layout/StaffChangePassword.vue';
import StaffRecovery from '../../components/layout/StaffRecovery.vue';
import StaffRecoveryEmail from '../../components/layout/StaffRecoveryEmail.vue';
import { useStaffSession } from '../../stores/staff-session';
import { getStaffOverview, type StaffOverview } from '../../services/staff-overview';
import { addDays, formatDate } from '../../utils/stay';

const session = useStaffSession();
const router = useRouter();
const staffId = session.state.staff?.id;
const permitted = computed(() => session.authenticated && session.state.staff?.id === staffId);
const overview = ref<StaffOverview | null>(null);
const selectedDate = ref('');
const loading = ref(false);
const error = ref('');
let revision = 0;
let alive = true;
onScopeDispose(() => {
    alive = false;
    revision++;
    overview.value = null;
});
watch(
    () => [session.state.status, session.state.staff?.id],
    () => {
        if (!permitted.value) {
            revision++;
            overview.value = null;
            if (!session.busy) void router.replace({ name: 'staff-login' });
        }
    },
);
async function load(today = false): Promise<void> {
    if (loading.value || !permitted.value) return;
    const current = ++revision;
    const date = today ? undefined : selectedDate.value || undefined;
    loading.value = true;
    error.value = '';
    overview.value = null;
    try {
        const result = await session.authorized((token) => getStaffOverview(token, date));
        if (!alive || current !== revision || !permitted.value) return;
        overview.value = result;
        selectedDate.value = result.date;
    } catch (failure) {
        if (alive && current === revision && permitted.value)
            error.value =
                failure instanceof Error ? failure.message : 'The workspace could not be loaded.';
    } finally {
        if (alive && current === revision) loading.value = false;
    }
}
const arrivalQuery = computed(() =>
    overview.value
        ? {
              arrivalFrom: overview.value.date,
              arrivalTo: addDays(overview.value.date, 1),
          }
        : {},
);
const updatedAt = computed(() =>
    overview.value
        ? new Intl.DateTimeFormat('en-GB', {
              timeZone: 'Asia/Ho_Chi_Minh',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
          }).format(new Date(overview.value.evaluatedAt))
        : '',
);
void load(true);
</script>

<template>
    <StaffShell>
        <main id="main-content" class="staff-home page-width">
            <header class="staff-welcome">
                <p class="eyebrow">THE SEREIN WORKSPACE</p>
                <h1>Front desk overview.</h1>
                <p>A clear view of the stays ahead. One thoughtful detail at a time.</p>
            </header>
            <form class="operations-toolbar" @submit.prevent="load()">
                <DatePicker
                    v-model:start="selectedDate"
                    label="Hotel date"
                    :disabled="loading || session.busy"
                />
                <button class="button button-dark" :disabled="loading || session.busy">
                    View day
                </button>
                <button
                    class="text-link"
                    type="button"
                    :disabled="loading || session.busy"
                    @click="load(true)"
                >
                    Today
                </button>
                <span>Ho Chi Minh City · UTC+7</span>
            </form>
            <div v-if="loading" class="staff-session-loading" role="status">
                <span class="loading-spinner"></span>Preparing your daily overview…
            </div>
            <section v-else-if="error" class="staff-session-card" role="alert">
                <h2>A small pause.</h2>
                <p>{{ error }}</p>
                <button class="button button-dark" @click="load()">Try again</button>
            </section>
            <template v-else-if="overview">
                <div class="operations-heading">
                    <p class="eyebrow">{{ formatDate(overview.date) }} · DAILY OVERVIEW</p>
                    <span>Updated {{ updatedAt }} ICT</span>
                </div>
                <dl class="operations-metrics">
                    <div>
                        <dt>Arrivals</dt>
                        <dd>{{ overview.counts.arrivals }}</dd>
                        <p>Confirmed stays starting today</p>
                    </div>
                    <div>
                        <dt>Departures</dt>
                        <dd>{{ overview.counts.departures }}</dd>
                        <p>Confirmed stays ending today</p>
                    </div>
                    <div>
                        <dt>Reserved tonight</dt>
                        <dd>{{ overview.counts.reservedRooms }}</dd>
                        <p>Active room-night allocations</p>
                    </div>
                    <div>
                        <dt>Remaining for sale</dt>
                        <dd>{{ overview.counts.availableRooms }}</dd>
                        <p>Published rooms with a daily rate</p>
                    </div>
                </dl>
                <div class="operations-layout">
                    <section class="operations-arrivals" aria-labelledby="arrivals-title">
                        <div class="operations-section-heading">
                            <div>
                                <p class="eyebrow">THE ARRIVALS BOOK</p>
                                <h2 id="arrivals-title">Expected today.</h2>
                            </div>
                            <div class="operations-arrival-links">
                                <RouterLink
                                    class="text-link"
                                    :to="{ name: 'staff-bookings', query: arrivalQuery }"
                                    >View arrivals →</RouterLink
                                >
                                <RouterLink
                                    class="text-link"
                                    :to="{
                                        name: 'staff-bookings',
                                        query: { ...arrivalQuery, needsRoom: 'true' },
                                    }"
                                    >Unassigned arrivals →</RouterLink
                                >
                            </div>
                        </div>
                        <p v-if="!overview.arrivals.length" class="operations-empty">
                            No confirmed arrivals for this date. A little room to prepare for what
                            comes next.
                        </p>
                        <ul v-else class="operations-arrival-list">
                            <li v-for="arrival in overview.arrivals" :key="arrival.id">
                                <div>
                                    <h3>{{ arrival.guestName }}</h3>
                                    <p>
                                        {{ arrival.roomNameSnapshot }} · {{ arrival.guests }} guests
                                        · until {{ formatDate(arrival.checkOut) }}
                                    </p>
                                    <span class="booking-reference">{{ arrival.reference }}</span>
                                </div>
                                <RouterLink
                                    class="text-link"
                                    :aria-label="`Open booking ${arrival.reference}`"
                                    :to="{
                                        name: 'staff-bookings',
                                        query: { ...arrivalQuery, reference: arrival.reference },
                                    }"
                                    >Open →</RouterLink
                                >
                            </li>
                        </ul>
                        <p v-if="overview.hasMoreArrivals" class="operations-note">
                            Showing the first six arrivals. Open the arrivals book for the full
                            list.
                        </p>
                    </section>
                    <aside class="operations-actions" aria-labelledby="workspace-title">
                        <p class="eyebrow">YOUR WORKSPACE</p>
                        <h2 id="workspace-title">Make every stay<br /><em>thoughtful.</em></h2>
                        <RouterLink :to="{ name: 'staff-physical-rooms' }"
                            >Physical room directory <span>→</span></RouterLink
                        >
                        <RouterLink :to="{ name: 'staff-bookings' }"
                            >Booking operations <span>→</span></RouterLink
                        >
                        <RouterLink
                            v-if="session.state.staff?.role === 'ADMIN'"
                            :to="{ name: 'staff-room-types' }"
                            >Rooms, rates &amp; inventory <span>→</span></RouterLink
                        >
                        <p class="operations-note">
                            Counts describe reservations, not completed check-ins or check-outs.
                            Cancelled stays are excluded. Availability can change before a booking
                            is committed.
                        </p>
                    </aside>
                </div>
            </template>
            <div v-if="session.state.staff" class="operations-account">
                <span>{{ session.state.staff.normalizedEmail }}</span><span
                    class="staff-role-badge"
                    >{{
                        session.state.staff.role === 'ADMIN' ? 'Administrator' : 'Receptionist'
                    }}</span
                >
            </div>
            <StaffChangePassword v-if="session.state.staff?.role === 'ADMIN'" />
            <StaffRecoveryEmail verify />
            <StaffRecovery v-if="session.state.staff?.role === 'ADMIN'" issue />
        </main>
    </StaffShell>
</template>

<style scoped>
.operations-arrival-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
}
</style>
