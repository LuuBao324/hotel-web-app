<script setup lang="ts">
import { onMounted, onScopeDispose, reactive, ref, watch } from 'vue';
import StaffShell from '../../components/layout/StaffShell.vue';
import StaffInvitation from '../../components/layout/StaffInvitation.vue';
import { useStaffSession } from '../../stores/staff-session';
import {
    listStaffEmployees,
    StaffApiError,
    type Employee,
    type EmployeeFilters,
} from '../../services/staff-api';

const session = useStaffSession();
const actorId = session.state.staff?.id;
const controller = new AbortController();
const form = reactive<EmployeeFilters>({ role: '', status: '' });
const applied = ref<EmployeeFilters>({ ...form });
const rows = ref<Employee[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(false);
const loaded = ref(false);
const error = ref('');

watch(
    () => [session.state.status, session.state.staff?.id, session.state.staff?.role],
    ([status, id, role]) => {
        if (
            status === 'anonymous' ||
            status === 'uncertain' ||
            (status === 'authenticated' && (id !== actorId || role !== 'ADMIN'))
        ) {
            controller.abort();
            rows.value = [];
            cursor.value = null;
            loaded.value = false;
            error.value = 'An administrator session is required.';
        }
    },
);

async function load(more = false) {
    if (loading.value || controller.signal.aborted || (more && !cursor.value)) return;
    const filters = more ? applied.value : { ...form };
    loading.value = true;
    error.value = '';
    if (!more) {
        rows.value = [];
        cursor.value = null;
        loaded.value = false;
    }
    try {
        const page = await session.authorized((token) =>
            listStaffEmployees(token, filters, more ? cursor.value : null, controller.signal),
        );
        if (controller.signal.aborted) return;
        rows.value = more ? [...rows.value, ...page.data] : page.data;
        cursor.value = page.nextCursor;
        applied.value = filters;
        loaded.value = true;
    } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof StaffApiError && [401, 403].includes(failure.status)) {
            rows.value = [];
            cursor.value = null;
            loaded.value = false;
        }
        error.value =
            failure instanceof StaffApiError
                ? failure.message
                : 'Could not load employees. Try again.';
    } finally {
        loading.value = false;
    }
}
onMounted(() => void load());
onScopeDispose(() => controller.abort());
</script>

<template>
    <StaffShell>
        <main id="main-content" class="staff-catalogue page-width">
            <header class="catalogue-heading">
                <div>
                    <h1>Employees</h1>
                    <p>Staff accounts, workspace roles and account access.</p>
                </div>
            </header>
            <StaffInvitation v-if="session.state.staff?.role === 'ADMIN'" @invited="load()" />
            <form class="employee-filters" @submit.prevent="load()">
                <label>
                    Role
                    <select v-model="form.role" :disabled="loading">
                        <option value="">All roles</option>
                        <option value="ADMIN">Administrator</option>
                        <option value="RECEPTIONIST">Receptionist</option>
                    </select>
                </label>
                <label>
                    Status
                    <select v-model="form.status" :disabled="loading">
                        <option value="">All statuses</option>
                        <option value="ACTIVE">Active</option>
                        <option value="PENDING">Pending activation</option>
                        <option value="DISABLED">Disabled</option>
                    </select>
                </label>
                <button type="submit" class="button button-dark" :disabled="loading">Apply</button>
            </form>
            <p v-if="loading" role="status">Loading employees…</p>
            <p v-if="error" role="alert">{{ error }}</p>
            <p v-if="loaded && !rows.length">No employees match these filters.</p>
            <div
                v-if="rows.length"
                class="employee-table"
                role="region"
                aria-label="Employee accounts"
                tabindex="0"
            >
                <table>
                    <caption class="sr-only">
                        Staff accounts
                    </caption>
                    <thead>
                        <tr>
                            <th scope="col">Employee</th>
                            <th scope="col">Role</th>
                            <th scope="col">Status</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in rows" :key="row.id">
                            <th scope="row">
                                <template v-if="row.displayName">
                                    {{ row.displayName }}<small>{{ row.normalizedEmail }}</small>
                                </template>
                                <template v-else>{{ row.normalizedEmail }}</template>
                            </th>
                            <td>{{ row.role === 'ADMIN' ? 'Administrator' : 'Receptionist' }}</td>
                            <td>
                                {{
                                    row.isActive
                                        ? 'Active'
                                        : row.isPendingActivation
                                          ? 'Pending activation'
                                          : 'Disabled'
                                }}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <button
                v-if="cursor"
                type="button"
                class="button button-outline employee-more"
                :disabled="loading"
                @click="load(true)"
            >
                Load more employees
            </button>
        </main>
    </StaffShell>
</template>

<style scoped>
.employee-filters {
    display: flex;
    align-items: flex-end;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-bottom: 1.25rem;
}
.employee-filters label {
    display: grid;
    gap: 0.35rem;
}
.employee-filters select {
    background: white;
    border: 1px solid #9aa397;
    border-radius: 0.25rem;
    padding: 0.6rem;
}
.employee-table {
    overflow-x: auto;
}
table {
    width: 100%;
    border-collapse: collapse;
    background: #fff;
}
th,
td {
    padding: 0.8rem;
    border-bottom: 1px solid #d7ddd4;
    text-align: left;
}
thead {
    background: #e9eee7;
}
tbody th small {
    display: block;
    font-weight: normal;
}
tbody th {
    overflow-wrap: anywhere;
}
.employee-more {
    margin-top: 1rem;
}
</style>
