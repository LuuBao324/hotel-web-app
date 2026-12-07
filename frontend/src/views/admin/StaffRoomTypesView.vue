<script setup lang="ts">
import { nextTick, onScopeDispose, reactive, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { useStaffSession } from '../../stores/staff-session';
import {
    staffRoomTypesApi,
    RoomTypeApiError,
    type StaffRoomInput,
    type StaffRoomType,
} from '../../services/staff-room-types';
import { formatVnd } from '../../utils/stay';

const session = useStaffSession();
const pageStaffId = session.state.staff?.id;
const router = useRouter();
const rooms = ref<StaffRoomType[]>([]);
const nextCursor = ref<number | null>(null);
const loading = ref(false);
const saving = ref(false);
const forbidden = ref(false);
const error = ref('');
const success = ref('');
const mode = ref<'closed' | 'new' | 'edit'>('closed');
const selected = ref<StaffRoomType | null>(null);
const stale = ref(false);
const editorHeading = ref<HTMLHeadingElement | null>(null);
const errorBanner = ref<HTMLDivElement | null>(null);
const form = reactive<{
    slug: string;
    name: string;
    description: string;
    pricePerNight: number | string;
    maxGuests: number | string;
}>({ slug: '', name: '', description: '', pricePerNight: 0, maxGuests: 2 });
let active: AbortController | undefined;
let generation = 0;

function handleError(failure: unknown): void {
    error.value =
        failure instanceof Error ? failure.message : 'The catalogue could not be updated.';
    if (failure instanceof RoomTypeApiError && failure.status === 403) {
        forbidden.value = true;
        rooms.value = [];
        mode.value = 'closed';
        selected.value = null;
    }
    if (failure instanceof RoomTypeApiError && failure.code === 'ROOM_TYPE_CHANGED')
        stale.value = true;
    void nextTick(() => errorBanner.value?.focus());
}

async function load(more = false): Promise<void> {
    if (loading.value || saving.value) return;
    active?.abort();
    active = new AbortController();
    const signal = active.signal;
    const current = ++generation;
    loading.value = true;
    if (!stale.value) error.value = '';
    try {
        const page = await session.authorized((token) =>
            staffRoomTypesApi.list(
                token,
                more ? (nextCursor.value ?? undefined) : undefined,
                signal,
            ),
        );
        if (current !== generation) return;
        rooms.value = more
            ? [
                  ...rooms.value,
                  ...page.data.filter(
                      (row) => !rooms.value.some((existing) => existing.id === row.id),
                  ),
              ]
            : page.data;
        nextCursor.value = page.pagination.nextCursor;
    } catch (failure) {
        if (current === generation && !signal.aborted) handleError(failure);
    } finally {
        if (current === generation) loading.value = false;
    }
}

function closeEditor(): void {
    mode.value = 'closed';
    selected.value = null;
    stale.value = false;
}
async function focusEditor(): Promise<void> {
    await nextTick();
    editorHeading.value?.focus();
}
async function newRoom(): Promise<void> {
    if (session.busy || mode.value !== 'closed') return;
    selected.value = null;
    mode.value = 'new';
    stale.value = false;
    error.value = '';
    success.value = '';
    Object.assign(form, { slug: '', name: '', description: '', pricePerNight: 0, maxGuests: 2 });
    await focusEditor();
}
async function editRoom(id: number): Promise<void> {
    if (session.busy || saving.value) return;
    saving.value = true;
    error.value = '';
    success.value = '';
    try {
        const room = await session.authorized((token) => staffRoomTypesApi.detail(token, id));
        rooms.value = rooms.value.map((row) => (row.id === room.id ? room : row));
        selected.value = room;
        mode.value = 'edit';
        stale.value = false;
        Object.assign(form, {
            slug: room.slug,
            name: room.name,
            description: room.description,
            pricePerNight: room.pricePerNight,
            maxGuests: room.maxGuests,
        });
        await focusEditor();
    } catch (failure) {
        handleError(failure);
    } finally {
        saving.value = false;
    }
}
async function save(): Promise<void> {
    if (session.busy || saving.value || stale.value || mode.value === 'closed') return;
    error.value = '';
    success.value = '';
    const price = Number(form.pricePerNight);
    const guests = Number(form.maxGuests);
    if (
        form.pricePerNight === '' ||
        form.maxGuests === '' ||
        !Number.isSafeInteger(price) ||
        price < 0 ||
        !Number.isInteger(guests) ||
        guests < 1 ||
        guests > 20
    ) {
        error.value = 'Enter a whole-VND price and a guest capacity from 1 to 20.';
        return;
    }
    const input: StaffRoomInput = {
        slug: form.slug.trim(),
        name: form.name.trim(),
        description: form.description.trim(),
        pricePerNight: price,
        maxGuests: guests,
    };
    saving.value = true;
    const current = selected.value;
    try {
        const saved = await session.authorized((token) =>
            current
                ? staffRoomTypesApi.update(token, current.id, input, current.version)
                : staffRoomTypesApi.create(token, input),
        );
        if (current) rooms.value = rooms.value.map((room) => (room.id === saved.id ? saved : room));
        closeEditor();
        success.value = current
            ? 'Room type saved.'
            : 'Room type created as a draft. Daily rates and inventory are configured separately.';
        saving.value = false;
        if (!current) await load();
    } catch (failure) {
        handleError(failure);
    } finally {
        saving.value = false;
    }
}
async function changePublication(room: StaffRoomType): Promise<void> {
    if (session.busy || saving.value || mode.value !== 'closed') return;
    saving.value = true;
    error.value = '';
    success.value = '';
    try {
        const updated = await session.authorized((token) =>
            staffRoomTypesApi.publication(token, room),
        );
        rooms.value = rooms.value.map((row) => (row.id === updated.id ? updated : row));
        success.value = updated.isPublished
            ? 'Room type published. Date searches still require daily rates and inventory.'
            : 'Room type unpublished. Existing bookings are retained.';
    } catch (failure) {
        handleError(failure);
    } finally {
        saving.value = false;
    }
}

watch(
    () => [session.state.status, session.state.staff?.id, session.state.staff?.role],
    ([status, id, role]) => {
        if (status === 'anonymous' || status === 'uncertain') {
            generation++;
            active?.abort();
            rooms.value = [];
            closeEditor();
            void router.replace({ name: 'staff-login' });
        } else if (status === 'authenticated' && id !== pageStaffId) {
            generation++;
            active?.abort();
            rooms.value = [];
            closeEditor();
            void router.replace({ name: 'staff-home' });
        } else if (status === 'authenticated' && role !== 'ADMIN') {
            forbidden.value = true;
            rooms.value = [];
            closeEditor();
        }
    },
    { immediate: true },
);
void load();
onScopeDispose(() => {
    generation++;
    active?.abort();
});
</script>

<template>
    <StaffShell>
        <main id="main-content" class="staff-catalogue page-width">
            <nav class="breadcrumbs" aria-label="Breadcrumb">
                <RouterLink :to="{ name: 'staff-home' }">Workspace</RouterLink><span>/</span
                ><span>Room types</span>
            </nav>
            <header class="catalogue-heading">
                <div>
                    <p class="eyebrow">THE SHAPE OF A STAY</p>
                    <h1>Rooms, <em>considered.</em></h1>
                    <p>Manage the catalogue. Keep every future stay in mind.</p>
                </div>
                <button
                    v-if="!forbidden"
                    class="button button-dark"
                    :disabled="session.busy || loading || saving || mode !== 'closed'"
                    @click="newRoom"
                >
                    Add room type
                </button>
            </header>
            <div v-if="error" ref="errorBanner" tabindex="-1" class="checkout-error" role="alert">
                {{ error }}
                <p v-if="stale && selected">Your entries are kept until you choose to reload.</p>
                <button
                    v-if="stale && selected"
                    class="text-link"
                    :disabled="saving"
                    @click="editRoom(selected.id)"
                >
                    Reload latest room details</button
                ><button
                    v-else-if="!forbidden"
                    class="text-link"
                    :disabled="loading || saving"
                    @click="load()"
                >
                    Refresh catalogue
                </button>
            </div>
            <p v-if="success" class="staff-message" role="status">{{ success }}</p>
            <p v-if="session.busy" class="staff-session-loading" role="status">
                Verifying staff access…
            </p>
            <section v-else-if="forbidden" class="empty-state">
                <h2>Administrator access required.</h2>
                <p>Your current role cannot manage room types.</p>
                <RouterLink class="button button-dark" :to="{ name: 'staff-home' }"
                    >Return to workspace</RouterLink
                >
            </section>
            <div
                v-else
                class="catalogue-layout"
                :class="{ 'catalogue-with-editor': mode !== 'closed' }"
            >
                <section
                    class="catalogue-list"
                    aria-label="Room-type catalogue"
                    :aria-busy="loading"
                >
                    <div class="catalogue-toolbar">
                        <span>{{ rooms.length }} loaded · newest first</span
                        ><button class="text-link" :disabled="loading || saving" @click="load()">
                            Refresh
                        </button>
                    </div>
                    <p
                        v-if="loading && rooms.length === 0"
                        role="status"
                        class="staff-session-loading"
                    >
                        <span class="loading-spinner"></span>Loading room types…
                    </p>
                    <div v-else-if="!loading && rooms.length === 0" class="empty-state">
                        <h2>A fresh start.</h2>
                        <p>No room types have been created.</p>
                    </div>
                    <article v-for="room in rooms" :key="room.id" class="catalogue-row">
                        <div class="catalogue-row-heading">
                            <div>
                                <h2>{{ room.name }}</h2>
                                <p class="catalogue-slug">{{ room.slug }}</p>
                            </div>
                            <span
                                class="catalogue-status"
                                :class="{ 'is-published': room.isPublished }"
                                >{{ room.isPublished ? 'Published' : 'Draft' }}</span
                            >
                        </div>
                        <p class="catalogue-description">{{ room.description }}</p>
                        <div class="catalogue-row-bottom">
                            <p>
                                <strong>{{ formatVnd(room.pricePerNight) }} VND</strong
                                ><span>starting price · up to {{ room.maxGuests }} guests</span>
                            </p>
                            <div>
                                <RouterLink
                                    v-if="mode === 'closed' && !saving && !loading"
                                    class="text-link"
                                    :to="{ name: 'staff-calendar', params: { id: room.id } }"
                                    >Rates &amp; inventory</RouterLink
                                >
                                <button
                                    class="text-link"
                                    :aria-label="`Edit ${room.name}`"
                                    :disabled="saving || loading || mode !== 'closed'"
                                    @click="editRoom(room.id)"
                                >
                                    Edit</button
                                ><button
                                    class="text-link"
                                    :aria-label="`${room.isPublished ? 'Unpublish' : 'Publish'} ${room.name}`"
                                    :disabled="saving || loading || mode !== 'closed'"
                                    @click="changePublication(room)"
                                >
                                    {{ room.isPublished ? 'Unpublish' : 'Publish' }}
                                </button>
                            </div>
                        </div>
                    </article>
                    <button
                        v-if="nextCursor"
                        class="button button-dark catalogue-more"
                        :disabled="loading || saving"
                        @click="load(true)"
                    >
                        {{ loading ? 'Loading…' : 'Load more room types' }}
                    </button>
                </section>
                <section
                    v-if="mode !== 'closed'"
                    class="catalogue-editor"
                    aria-labelledby="room-editor-title"
                >
                    <p class="eyebrow">
                        {{ mode === 'new' ? 'A NEW QUIET CORNER' : 'THOUGHTFUL CHANGES' }}
                    </p>
                    <h2 id="room-editor-title" ref="editorHeading" tabindex="-1">
                        {{ mode === 'new' ? 'Create a room type.' : 'Edit room type.' }}
                    </h2>
                    <form @submit.prevent="save">
                        <fieldset :disabled="saving">
                            <div class="guest-fields">
                                <label
                                    >Room name<input v-model="form.name" required maxlength="120"
                                /></label>
                                <label
                                    >Unique slug<input
                                        v-model="form.slug"
                                        required
                                        maxlength="100"
                                        pattern="[a-z0-9]+(-[a-z0-9]+)*"
                                    /><small
                                        >Lowercase words with hyphens, such as garden-room.</small
                                    ></label
                                >
                                <label
                                    >Description<textarea
                                        v-model="form.description"
                                        required
                                        maxlength="2000"
                                        rows="5"
                                    ></textarea>
                                </label>
                                <label
                                    >Starting price (VND)<input
                                        v-model="form.pricePerNight"
                                        type="number"
                                        min="0"
                                        max="2147483647"
                                        step="1"
                                        required
                                    /><small
                                        >Catalogue price only. Nightly rates and confirmed booking
                                        prices are kept separately.</small
                                    ></label
                                >
                                <label
                                    >Maximum guests<input
                                        v-model="form.maxGuests"
                                        type="number"
                                        min="1"
                                        max="20"
                                        step="1"
                                        required
                                /></label>
                            </div>
                            <p class="checkout-note">
                                {{
                                    mode === 'new'
                                        ? 'New room types start as drafts. Publishing does not create nightly rates or inventory.'
                                        : 'Changes apply to the catalogue. Existing bookings retain their accepted room name and prices.'
                                }}
                            </p>
                            <div class="catalogue-form-actions">
                                <button
                                    class="button button-dark"
                                    :disabled="saving || stale"
                                    type="submit"
                                >
                                    {{
                                        saving
                                            ? 'Saving…'
                                            : mode === 'new'
                                              ? 'Create draft'
                                              : 'Save changes'
                                    }}</button><button
                                    type="button"
                                    class="text-link"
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
