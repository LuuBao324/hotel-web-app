<script setup lang="ts">
import { computed, nextTick, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { useStaffSession } from '../../stores/staff-session';
import {
    physicalRoomsApi,
    housekeepingLabels,
    type HousekeepingUpdate,
    type CleaningTaskAction,
    PhysicalRoomError,
    type PhysicalRoom,
    type PhysicalRoomInput,
    type RoomState,
} from '../../services/physical-rooms';
import { staffRoomTypesApi } from '../../services/staff-room-types';
import { StaffApiError } from '../../services/staff-api';

const session = useStaffSession();
const router = useRouter();
const actorId = session.state.staff?.id;
const actorRole = session.state.staff?.role;
const canEdit = computed(() => session.state.staff?.role === 'ADMIN');
const rooms = ref<PhysicalRoom[]>([]);
const types = ref<{ id: number; name: string }[]>([]);
const typeCursor = ref<number | null>(null);
const cursor = ref<number | null>(null);
const filter = ref<RoomState>('ALL');
const loading = ref(false);
const saving = ref(false);
const invalid = ref(false);
const blocked = ref(false);
const error = ref('');
const success = ref('');
const editing = ref(false);
const selected = ref<PhysicalRoom | null>(null);
const heading = ref<HTMLHeadingElement | null>(null);
const form = reactive<{
    number: string;
    floor: number | string;
    roomTypeId: string;
    isActive: boolean;
}>({ number: '', floor: '1', roomTypeId: '', isActive: true });
const busy = computed(() => loading.value || saving.value || session.busy || invalid.value);
let revision = 0;
let active: AbortController | undefined;

function closeEditor() {
    editing.value = false;
    selected.value = null;
    blocked.value = false;
}
function fail(failure: unknown) {
    error.value =
        failure instanceof Error ? failure.message : 'The room directory could not be loaded.';
    if (
        failure instanceof PhysicalRoomError &&
        ['RESULT_UNKNOWN', 'PHYSICAL_ROOM_CHANGED'].includes(failure.code)
    )
        blocked.value = true;
    if (failure instanceof StaffApiError && failure.status === 403) {
        invalid.value = true;
        rooms.value = [];
        types.value = [];
        closeEditor();
    }
}
async function load(more = false) {
    if (busy.value) return;
    loading.value = true;
    error.value = '';
    if (!more) {
        rooms.value = [];
        cursor.value = null;
    }
    const current = ++revision;
    active?.abort();
    active = new AbortController();
    const signal = active.signal;
    try {
        const page = await session.authorized((token) =>
            physicalRoomsApi.list(
                token,
                filter.value,
                more ? (cursor.value ?? undefined) : undefined,
                signal,
            ),
        );
        if (revision !== current) return;
        rooms.value = more
            ? [
                  ...rooms.value,
                  ...page.data.filter((room) => !rooms.value.some((old) => old.id === room.id)),
              ]
            : page.data;
        cursor.value = page.nextCursor;
        if (!more) closeEditor();
    } catch (failure) {
        if (revision === current && !signal.aborted) fail(failure);
    } finally {
        if (revision === current) loading.value = false;
    }
}
async function loadTypes(more = false) {
    if (busy.value || !canEdit.value) return;
    loading.value = true;
    const current = revision;
    try {
        const page = await session.authorized((token) =>
            staffRoomTypesApi.list(token, more ? (typeCursor.value ?? undefined) : undefined),
        );
        if (current !== revision) return;
        types.value = more
            ? [
                  ...types.value,
                  ...page.data.filter((type) => !types.value.some((old) => old.id === type.id)),
              ]
            : page.data;
        if (selected.value && !types.value.some((type) => type.id === selected.value?.roomTypeId))
            types.value.push(selected.value.roomType);
        typeCursor.value = page.pagination.nextCursor;
    } catch (failure) {
        if (current === revision) fail(failure);
    } finally {
        if (current === revision) loading.value = false;
    }
}
async function openEditor(room?: PhysicalRoom) {
    if (busy.value || !canEdit.value) return;
    error.value = '';
    success.value = '';
    saving.value = true;
    const current = revision;
    try {
        const latest = room
            ? await session.authorized((token) => physicalRoomsApi.detail(token, room.id))
            : null;
        if (current !== revision) return;
        if (latest && !types.value.some((type) => type.id === latest.roomTypeId))
            types.value.push(latest.roomType);
        selected.value = latest;
        editing.value = true;
        blocked.value = false;
        Object.assign(
            form,
            latest
                ? {
                      number: latest.number,
                      floor: String(latest.floor),
                      roomTypeId: String(latest.roomTypeId),
                      isActive: latest.isActive,
                  }
                : { number: '', floor: '1', roomTypeId: '', isActive: true },
        );
        await nextTick();
        if (current === revision) heading.value?.focus();
    } catch (failure) {
        if (current === revision) fail(failure);
    } finally {
        if (current === revision) saving.value = false;
    }
}
async function save() {
    if (busy.value || blocked.value || !editing.value || !canEdit.value) return;
    const input: PhysicalRoomInput = {
        number: form.number.trim().toUpperCase(),
        floor: Number(form.floor),
        roomTypeId: Number(form.roomTypeId),
        isActive: form.isActive,
    };
    if (
        !/^[A-Z0-9][A-Z0-9-]{0,11}$/.test(input.number) ||
        (typeof form.floor === 'string' && form.floor.trim() === '') ||
        !Number.isInteger(input.floor) ||
        input.floor < -5 ||
        input.floor > 200 ||
        !Number.isSafeInteger(input.roomTypeId) ||
        input.roomTypeId < 1
    ) {
        error.value = 'Enter a valid room number, floor from -5 to 200 and room type.';
        return;
    }
    saving.value = true;
    error.value = '';
    success.value = '';
    const current = revision;
    const room = selected.value;
    try {
        await session.authorized((token) =>
            room
                ? physicalRoomsApi.update(token, room.id, input, room.version)
                : physicalRoomsApi.create(token, input),
        );
        if (current !== revision) return;
        closeEditor();
        success.value = room ? 'Physical room updated.' : 'Physical room added.';
        saving.value = false;
        await load();
    } catch (failure) {
        if (current === revision) fail(failure);
    } finally {
        if (current === revision) saving.value = false;
    }
}
async function applyCleaningTask(room: PhysicalRoom, action: CleaningTaskAction) {
    const task = room.cleaningTasks[0];
    if (!task || busy.value || blocked.value || editing.value) return;
    const current = revision;
    saving.value = true;
    error.value = '';
    success.value = '';
    try {
        const saved = await session.authorized((token) =>
            physicalRoomsApi.applyCleaningTask(token, room.id, task.id, action),
        );
        if (revision !== current) return;
        rooms.value = rooms.value.flatMap((row) => {
            if (row.id !== saved.id) return [row];
            return filter.value === 'CLEANING' && !saved.cleaningTasks.length ? [] : [saved];
        });
        success.value =
            action === 'CLAIM'
                ? `Cleaning task claimed for room ${room.number}.`
                : `Cleaning task completed for room ${room.number}.`;
    } catch (failure) {
        if (revision === current) fail(failure);
    } finally {
        if (revision === current) saving.value = false;
    }
}

async function updateHousekeeping(room: PhysicalRoom, event: Event) {
    if (!(event.target instanceof HTMLSelectElement)) return;
    const status = event.target.value;
    event.target.value = room.housekeepingStatus;
    if (busy.value || blocked.value || editing.value || status === room.housekeepingStatus) return;
    if (status !== 'DIRTY' && status !== 'CLEANING' && status !== 'READY') return;
    const nextStatus: HousekeepingUpdate = status;
    const current = revision;
    saving.value = true;
    error.value = '';
    success.value = '';
    try {
        const saved = await session.authorized((token) =>
            physicalRoomsApi.updateHousekeeping(token, room.id, nextStatus, room.version),
        );
        if (revision !== current) return;
        rooms.value = rooms.value.map((row) => (row.id === saved.id ? saved : row));
        success.value = `Room ${saved.number} housekeeping updated.`;
    } catch (failure) {
        if (revision === current) fail(failure);
    } finally {
        if (revision === current) saving.value = false;
    }
}
watch(
    () => [session.state.status, session.state.staff?.id, session.state.staff?.role],
    ([status, id, role]) => {
        if (
            status === 'anonymous' ||
            status === 'uncertain' ||
            (status === 'authenticated' && (id !== actorId || role !== actorRole))
        ) {
            revision++;
            active?.abort();
            invalid.value = true;
            rooms.value = [];
            types.value = [];
            closeEditor();
            void router.replace({
                name: status === 'authenticated' ? 'staff-home' : 'staff-login',
            });
        }
    },
    { immediate: true },
);
async function initialize() {
    await load();
    await loadTypes();
}
void initialize();
onScopeDispose(() => {
    revision++;
    active?.abort();
});
</script>

<template>
    <StaffShell>
        <main id="main-content" class="staff-catalogue physical-room-directory page-width">
            <nav class="breadcrumbs" aria-label="Breadcrumb">
                <RouterLink :to="{ name: 'staff-home' }">Workspace</RouterLink><span>/</span
                ><span>Physical rooms</span>
            </nav>
            <header class="catalogue-heading">
                <div>
                    <p class="eyebrow">BEHIND EVERY STAY</p>
                    <h1>Physical rooms.</h1>
                    <p>Keep room numbers, floors and room types in order.</p>
                </div>
                <button
                    v-if="canEdit"
                    class="button button-dark"
                    :disabled="busy"
                    @click="openEditor()"
                >
                    Add physical room
                </button>
            </header>
            <p class="checkout-note">
                This directory records the hotel's physical rooms. Sellable rooms for each night are
                managed separately in the inventory calendar. Assign physical rooms from booking
                details and manage cleaning tasks from the directory.
            </p>
            <div v-if="error" class="checkout-error" role="alert">
                {{ error }}
                <p v-if="blocked">
                    Your entries are kept. Reload the room or refresh the directory before saving
                    again.
                </p>
                <button class="text-link" :disabled="busy" @click="load()">Refresh directory</button
                ><button
                    v-if="blocked && selected"
                    class="text-link"
                    :disabled="busy"
                    @click="openEditor(selected)"
                >
                    Reload room details
                </button>
            </div>
            <p v-if="success" class="staff-message" role="status">{{ success }}</p>
            <div
                v-if="!invalid"
                class="catalogue-layout"
                :class="{ 'catalogue-with-editor': editing }"
            >
                <section class="catalogue-list" aria-label="Physical rooms" :aria-busy="loading">
                    <div class="catalogue-toolbar">
                        <label
                            >Show
                            <select v-model="filter" :disabled="busy" @change="load()">
                                <option value="ALL">All rooms</option>
                                <option value="CLEANING">Open cleaning tasks</option>
                                <option value="ACTIVE">Active rooms</option>
                                <option value="INACTIVE">Inactive rooms</option>
                            </select></label
                        ><span>{{ rooms.length }} loaded · newest first</span
                        ><button class="text-link" :disabled="busy" @click="load()">Refresh</button>
                    </div>
                    <p v-if="loading" role="status" class="staff-session-loading">
                        Loading room directory…
                    </p>
                    <div v-else-if="rooms.length === 0" class="empty-state">
                        <h2>No rooms here yet.</h2>
                        <p>
                            {{
                                filter === 'ALL'
                                    ? 'Add the physical rooms in your hotel to get started.'
                                    : 'No rooms match this filter.'
                            }}
                        </p>
                    </div>
                    <article v-for="room in rooms" :key="room.id" class="catalogue-row">
                        <div>
                            <p class="eyebrow">
                                FLOOR {{ room.floor }} · {{ room.isActive ? 'ACTIVE' : 'INACTIVE' }}
                            </p>
                            <h2>Room {{ room.number }}</h2>
                            <p>{{ room.roomType.name }}</p>
                        </div>
                        <button
                            v-if="canEdit"
                            class="text-link"
                            :disabled="busy"
                            @click="openEditor(room)"
                        >
                            Edit room {{ room.number }}
                        </button>
                        <div v-if="room.cleaningTasks[0]" class="room-housekeeping">
                            <p>
                                <strong>{{
                                    room.cleaningTasks[0].source === 'ROOM_MOVE'
                                        ? 'Room move cleaning'
                                        : 'Checkout cleaning'
                                }}</strong>
                                ·
                                {{ housekeepingLabels[room.housekeepingStatus] }}
                            </p>
                            <button
                                v-if="!room.cleaningTasks[0].claimedById"
                                type="button"
                                class="button button-outline"
                                :disabled="busy || blocked || editing"
                                :aria-label="'Claim cleaning task for room ' + room.number"
                                @click="applyCleaningTask(room, 'CLAIM')"
                            >
                                Claim task
                            </button>
                            <template v-else>
                                <small>{{
                                    room.cleaningTasks[0].claimedById === actorId
                                        ? 'Assigned to you'
                                        : 'Claimed by another staff member'
                                }}</small>
                                <button
                                    v-if="room.cleaningTasks[0].claimedById === actorId || canEdit"
                                    type="button"
                                    class="button button-outline"
                                    :disabled="busy || blocked || editing"
                                    :aria-label="'Complete cleaning for room ' + room.number"
                                    @click="applyCleaningTask(room, 'COMPLETE')"
                                >
                                    Complete cleaning
                                </button>
                            </template>
                        </div>
                        <label v-else-if="room.isActive" class="room-housekeeping">
                            <span
                                >Housekeeping<span class="sr-only">
                                    for room {{ room.number }}</span
                                ></span
                            >
                            <select
                                :value="room.housekeepingStatus"
                                :disabled="busy || blocked || editing"
                                @change="updateHousekeeping(room, $event)"
                            >
                                <option disabled value="UNKNOWN">
                                    {{ housekeepingLabels.UNKNOWN }}
                                </option>
                                <option value="DIRTY">{{ housekeepingLabels.DIRTY }}</option>
                                <option value="CLEANING">{{ housekeepingLabels.CLEANING }}</option>
                                <option value="READY">{{ housekeepingLabels.READY }}</option>
                            </select>
                        </label>
                        <small v-else
                            >Housekeeping: {{ housekeepingLabels[room.housekeepingStatus] }}</small
                        >
                    </article>
                    <button
                        v-if="cursor"
                        class="button button-outline"
                        :disabled="busy"
                        @click="load(true)"
                    >
                        Load more rooms
                    </button>
                </section>
                <section
                    v-if="editing && canEdit"
                    class="catalogue-editor"
                    aria-labelledby="physical-room-heading"
                >
                    <h2 id="physical-room-heading" ref="heading" tabindex="-1">
                        {{ selected ? `Edit room ${selected.number}` : 'Add a physical room' }}
                    </h2>
                    <form @submit.prevent="save">
                        <fieldset :disabled="busy">
                            <div class="guest-fields">
                                <label
                                    >Room number<input
                                        v-model="form.number"
                                        required
                                        maxlength="12"
                                        pattern="[A-Za-z0-9][A-Za-z0-9-]{0,11}"
                                        autocomplete="off"
                                    /><small
                                        >Unique across the hotel, including inactive rooms.</small
                                    ></label
                                >
                                <label
                                    >Floor<input
                                        v-model="form.floor"
                                        type="number"
                                        min="-5"
                                        max="200"
                                        step="1"
                                        required
                                /></label>
                                <label
                                    >Room type<select v-model="form.roomTypeId" required>
                                        <option disabled value="">Choose a room type</option>
                                        <option
                                            v-for="type in types"
                                            :key="type.id"
                                            :value="String(type.id)"
                                        >
                                            {{ type.name }}
                                        </option>
                                    </select></label
                                >
                                <button
                                    v-if="typeCursor"
                                    type="button"
                                    class="text-link"
                                    @click="loadTypes(true)"
                                >
                                    Load more room types
                                </button>
                                <button type="button" class="text-link" @click="loadTypes()">
                                    Refresh room types
                                </button>
                                <label class="physical-room-active"
                                    ><input v-model="form.isActive" type="checkbox" /> Active in the
                                    room directory</label
                                >
                            </div>
                            <p class="checkout-note">
                                Inactivating a room retains its record. It does not block any nights
                                in the sales calendar.
                            </p>
                            <div class="catalogue-form-actions">
                                <button
                                    class="button button-dark"
                                    type="submit"
                                    :disabled="blocked"
                                >
                                    {{ saving ? 'Saving…' : 'Save room' }}</button><button
                                    class="text-link"
                                    type="button"
                                    @click="closeEditor"
                                >
                                    Cancel
                                </button>
                            </div>
                        </fieldset>
                    </form>
                </section>
            </div>
        </main>
    </StaffShell>
</template>

<style scoped>
.room-housekeeping {
    display: grid;
    gap: 0.3rem;
    font-size: 0.875rem;
}
.room-housekeeping select {
    min-height: 44px;
    padding-inline: 0.65rem;
    border: 1px solid var(--line);
    border-radius: 0.4rem;
    background: var(--paper);
    color: var(--ink);
}
</style>
