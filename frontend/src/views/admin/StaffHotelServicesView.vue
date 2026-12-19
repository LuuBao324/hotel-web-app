<script setup lang="ts">
import { nextTick, onMounted, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { useStaffSession } from '../../stores/staff-session';
import {
    hotelServicesApi,
    serviceDepartmentLabels,
    type HotelServiceDraft,
    type StaffHotelService,
} from '../../services/hotel-services';
import { StaffApiError } from '../../services/staff-api';
import { formatVnd } from '../../utils/stay';

const session = useStaffSession();
const actorId = session.state.staff?.id;
const controller = new AbortController();
const services = ref<StaffHotelService[]>([]);
const cursor = ref<number | null>(null);
const loaded = ref(false);
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const notice = ref('');
const stale = ref(false);
const editing = ref(false);
const selected = ref<StaffHotelService>();
const nameInput = ref<HTMLInputElement | null>(null);
const draft = reactive<
    Omit<HotelServiceDraft, 'priceVnd' | 'advanceNoticeDays' | 'dailyCapacity'> & {
        priceVnd: number | '';
        advanceNoticeDays: number | '';
        dailyCapacity: number | '';
    }
>({
    name: '',
    description: '',
    priceVnd: '',
    advanceNoticeDays: 0,
    dailyCapacity: '',
    department: null,
    unit: 'PER_GUEST',
});

function closeEditor() {
    editing.value = false;
    selected.value = undefined;
}
watch(
    () => [session.state.status, session.state.staff?.id, session.state.staff?.role],
    ([status, id, role]) => {
        if (
            status === 'anonymous' ||
            status === 'uncertain' ||
            (status === 'authenticated' && (id !== actorId || role !== 'ADMIN'))
        ) {
            controller.abort();
            services.value = [];
            cursor.value = null;
            closeEditor();
            error.value = 'Sign in as an administrator to manage services.';
        }
    },
);
function fail(failure: unknown) {
    if (controller.signal.aborted) return;
    error.value =
        failure instanceof StaffApiError
            ? failure.message
            : 'Could not complete the request. Refresh the catalogue before retrying.';
    if (failure instanceof StaffApiError && [401, 403].includes(failure.status)) {
        services.value = [];
        cursor.value = null;
        loaded.value = false;
        closeEditor();
    }
}
async function load(more = false) {
    if (loading.value || saving.value || controller.signal.aborted) return;
    loading.value = true;
    error.value = '';
    notice.value = '';
    try {
        const page = await session.authorized((token) =>
            hotelServicesApi.listStaff(token, more ? cursor.value : null, controller.signal),
        );
        if (controller.signal.aborted) return;
        services.value = more ? [...services.value, ...page.data] : page.data;
        cursor.value = page.nextCursor;
        loaded.value = true;
        if (!more) {
            stale.value = false;
            closeEditor();
        }
    } catch (failure) {
        fail(failure);
    } finally {
        loading.value = false;
    }
}
async function openEditor(service?: StaffHotelService) {
    selected.value = service;
    Object.assign(draft, {
        name: service?.name ?? '',
        description: service?.description ?? '',
        unit: service?.unit ?? 'PER_GUEST',
        priceVnd: service?.priceVnd ?? '',
        advanceNoticeDays: service?.advanceNoticeDays ?? 0,
        dailyCapacity: service?.dailyCapacity ?? '',
        department: service?.department ?? null,
    });
    editing.value = true;
    error.value = '';
    notice.value = '';
    await nextTick();
    nameInput.value?.focus();
}
async function mutate(work: (token: string) => Promise<StaffHotelService>, message: string) {
    if (saving.value || loading.value || stale.value || controller.signal.aborted) return;
    saving.value = true;
    error.value = '';
    notice.value = '';
    try {
        const next = await session.authorized(work);
        if (controller.signal.aborted) return;
        services.value = services.value.some((service) => service.id === next.id)
            ? services.value.map((service) => (service.id === next.id ? next : service))
            : [next, ...services.value];
        notice.value = message;
        closeEditor();
    } catch (failure) {
        stale.value =
            !(failure instanceof StaffApiError) ||
            [0, 404, 409].includes(failure.status) ||
            (failure instanceof StaffApiError && failure.status >= 500);
        fail(failure);
    } finally {
        saving.value = false;
    }
}
async function save() {
    const priceVnd = draft.priceVnd;
    if (typeof priceVnd !== 'number' || !Number.isInteger(priceVnd) || priceVnd < 0) {
        error.value = 'Enter a whole VND price.';
        return;
    }
    const service = selected.value;
    const advanceNoticeDays = draft.advanceNoticeDays;
    if (
        typeof advanceNoticeDays !== 'number' ||
        !Number.isInteger(advanceNoticeDays) ||
        advanceNoticeDays < 0 ||
        advanceNoticeDays > 365
    ) {
        error.value = 'Enter 0 to 365 whole days of advance notice.';
        return;
    }
    const dailyCapacity = draft.dailyCapacity === '' ? null : draft.dailyCapacity;
    if (
        dailyCapacity !== null &&
        (!Number.isInteger(dailyCapacity) || dailyCapacity < 1 || dailyCapacity > 10000)
    ) {
        error.value = 'Enter a daily capacity from 1 to 10,000, or leave it blank.';
        return;
    }
    const input = { ...draft, priceVnd, advanceNoticeDays, dailyCapacity };
    await mutate(
        (token) => hotelServicesApi.save(token, controller.signal, input, service),
        service ? 'Service details saved.' : 'Service draft created.',
    );
}
function publish(service: StaffHotelService) {
    const visible = !service.isPublished;
    return mutate(
        (token) => hotelServicesApi.publish(token, controller.signal, service, visible),
        visible
            ? 'Service published to the guest catalogue.'
            : 'Service hidden from the guest catalogue.',
    );
}
onMounted(() => void load());
onScopeDispose(() => controller.abort());
</script>

<template>
    <StaffShell>
        <main id="main-content" class="staff-catalogue page-width">
            <header class="catalogue-heading">
                <div>
                    <h1>Hotel services</h1>
                    <p>Manage descriptions, prices and visibility in the guest catalogue.</p>
                </div>
                <button
                    type="button"
                    class="button button-dark"
                    :disabled="loading || saving || stale || controller.signal.aborted"
                    @click="openEditor()"
                >
                    New service
                </button>
            </header>
            <p v-if="notice" role="status">{{ notice }}</p>
            <p v-if="loading" role="status">Loading hotel services…</p>
            <div v-if="error" role="alert" class="service-error">
                {{ error }}
                <button
                    type="button"
                    class="button button-outline"
                    :disabled="loading || saving || controller.signal.aborted"
                    @click="load()"
                >
                    Refresh catalogue
                </button>
            </div>
            <form
                v-if="editing"
                class="service-editor"
                aria-labelledby="service-editor-title"
                @submit.prevent="save"
            >
                <h2 id="service-editor-title">{{ selected ? 'Edit service' : 'New service' }}</h2>
                <fieldset class="guest-fields" :disabled="saving">
                    <label
                        >Name<input ref="nameInput" v-model="draft.name" maxlength="100" required
                    /></label>
                    <label
                        >Price in VND<input
                            v-model.number="draft.priceVnd"
                            type="number"
                            min="0"
                            max="2147483647"
                            step="1"
                            required
                    /></label>
                    <label
                        >Price applies<select v-model="draft.unit">
                            <option value="PER_GUEST">Per guest</option>
                            <option value="PER_STAY">Per stay</option>
                        </select></label
                    >
                    <label>
                        Advance notice (days)
                        <input
                            v-model.number="draft.advanceNoticeDays"
                            type="number"
                            min="0"
                            max="365"
                            step="1"
                            required
                        />
                        <small>Use 0 to allow same-day requests.</small>
                    </label>
                    <label>
                        Daily capacity
                        <input
                            v-model.number="draft.dailyCapacity"
                            type="number"
                            min="1"
                            max="10000"
                            step="1"
                        />
                        <small
                            >{{
                                draft.unit === 'PER_GUEST' ? 'Guests per day.' : 'Requests per day.'
                            }}
                            Leave blank for no limit.</small
                        >
                    </label>
                    <label>
                        Department
                        <select v-model="draft.department">
                            <option :value="null">Unassigned</option>
                            <option
                                v-for="(label, code) in serviceDepartmentLabels"
                                :key="code"
                                :value="code"
                            >
                                {{ label }}
                            </option>
                        </select>
                    </label>
                    <label class="service-description"
                        >Description<textarea
                            v-model="draft.description"
                            maxlength="1000"
                            required
                            rows="3"
                        ></textarea>
                    </label>
                </fieldset>
                <div class="service-actions">
                    <button
                        class="button button-dark"
                        type="submit"
                        :disabled="loading || saving || stale"
                    >
                        {{ selected ? 'Save changes' : 'Create draft' }}
                    </button>
                    <button
                        class="button button-outline"
                        type="button"
                        :disabled="saving"
                        @click="closeEditor"
                    >
                        Cancel
                    </button>
                </div>
            </form>
            <p v-if="loaded && !services.length">
                No hotel services yet. Create a draft to get started.
            </p>
            <div
                v-if="services.length"
                class="service-table"
                role="region"
                aria-label="Service catalogue"
                tabindex="0"
            >
                <table>
                    <caption class="sr-only">
                        Hotel services and publication status
                    </caption>
                    <thead>
                        <tr>
                            <th scope="col">Service</th>
                            <th scope="col">Price</th>
                            <th scope="col">Daily capacity</th>
                            <th scope="col">Status</th>
                            <th scope="col">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="service in services" :key="service.id">
                            <th scope="row">
                                {{ service.name }}
                                <small>{{
                                    service.department
                                        ? serviceDepartmentLabels[service.department]
                                        : 'Unassigned'
                                }}</small>
                            </th>
                            <td>
                                {{ formatVnd(service.priceVnd) }} VND
                                <small>{{
                                    service.unit === 'PER_GUEST' ? 'per guest' : 'per stay'
                                }}</small>
                            </td>
                            <td>{{ service.dailyCapacity ?? 'Unlimited' }}</td>
                            <td>{{ service.isPublished ? 'Published' : 'Unpublished' }}</td>
                            <td>
                                <div class="service-actions">
                                    <button
                                        type="button"
                                        class="button button-outline"
                                        :aria-label="`Edit ${service.name}`"
                                        :disabled="loading || saving || stale || editing"
                                        @click="openEditor(service)"
                                    >
                                        Edit
                                    </button>
                                    <button
                                        type="button"
                                        class="button button-outline"
                                        :aria-label="`${service.isPublished ? 'Hide' : 'Publish'} ${service.name}`"
                                        :disabled="loading || saving || stale || editing"
                                        @click="publish(service)"
                                    >
                                        {{ service.isPublished ? 'Hide' : 'Publish' }}
                                    </button>
                                </div>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div class="service-actions catalogue-links">
                <button
                    v-if="cursor !== null"
                    type="button"
                    class="button button-outline"
                    :disabled="loading || saving || editing"
                    @click="load(true)"
                >
                    Load more
                </button>
                <RouterLink :to="{ name: 'hotel-services' }" class="text-link"
                    >View guest catalogue</RouterLink
                >
            </div>
        </main>
    </StaffShell>
</template>

<style scoped>
.service-editor,
.service-error {
    padding: 1rem;
    border: 1px solid #d7ddd4;
    margin-bottom: 1rem;
    background: white;
}
.service-editor h2 {
    margin-bottom: 0.65rem;
}
.service-editor fieldset,
.service-actions,
.catalogue-links {
    margin-top: 0.65rem;
}
.service-description {
    grid-column: 1 / -1;
}
.service-editor textarea,
.service-editor select {
    padding: 0.65rem;
    border: 1px solid #9aa397;
    background: white;
    width: 100%;
}
.service-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
}
.service-table {
    overflow-x: auto;
}
.service-table table {
    width: 100%;
    border-collapse: collapse;
    background: white;
}
.service-table th,
.service-table td {
    padding: 0.8rem;
    text-align: left;
    border-bottom: 1px solid #d7ddd4;
}
.service-table thead {
    background: #e9eee7;
}
.service-table small {
    display: block;
}
</style>
