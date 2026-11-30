<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useRoomType } from '../../composables/useRoomType';

const route = useRoute();

const roomId = computed(() => {
    const value = route.params.id;

    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
        return null;
    }

    const id = Number(value);

    return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
});

const { room, isLoading, isNotFound, errorMessage, loadRoom } = useRoomType();

interface GuestForm {
    fullName: string;
    email: string;
}

const form = reactive<GuestForm>({
    fullName: '',
    email: '',
});

const errors = reactive({
    fullName: '',
    email: '',
});

const submitted = ref(false);

watch(
    roomId,
    (id) => {
        submitted.value = false;
        form.fullName = '';
        form.email = '';
        errors.fullName = '';
        errors.email = '';
        void loadRoom(id);
    },
    { immediate: true },
);

async function retryLoad(): Promise<void> {
    submitted.value = false;
    await loadRoom(roomId.value);
}

function submitForm(): void {
    submitted.value = false;

    errors.fullName = '';
    errors.email = '';

    if (!room.value || isLoading.value || errorMessage.value) {
        return;
    }

    if (form.fullName.trim().length < 2) {
        errors.fullName = 'Please enter at least 2 characters.';
    }

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailPattern.test(form.email)) {
        errors.email = 'Please enter a valid email address.';
    }

    if (errors.fullName || errors.email) {
        return;
    }

    submitted.value = true;
}
</script>
<template>
    <main class="mx-auto max-w-3xl p-6">
        <RouterLink :to="{ name: 'home' }" class="text-emerald-800 underline">
            Back to rooms
        </RouterLink>

        <h1 class="mt-6 text-3xl font-semibold">{{ room?.name ?? 'Room details' }}</h1>

        <p v-if="roomId === null" role="alert" class="mt-4 text-red-700">Invalid room ID.</p>
        <p v-else-if="isLoading" role="status" class="mt-4 text-stone-600">Loading room…</p>
        <div v-else-if="errorMessage" class="mt-4">
            <p role="alert" class="text-red-700">{{ errorMessage }}</p>
            <button type="button" class="mt-3 rounded border px-4 py-2" @click="retryLoad">
                Try again
            </button>
        </div>
        <p v-else-if="isNotFound" role="alert" class="mt-4 text-stone-600">
            This room could not be found. Please choose another room from the catalogue.
        </p>
        <section v-else-if="room" class="mt-6 rounded-xl border border-stone-200 bg-white p-6">
            <p class="leading-relaxed text-stone-600">{{ room.description }}</p>
            <dl class="mt-5 grid grid-cols-2 gap-3">
                <dt class="text-stone-500">Starting price per night</dt>
                <dd class="text-right font-medium">
                    {{
                        room.pricePerNight.toLocaleString('vi-VN', {
                            style: 'currency',
                            currency: 'VND',
                        })
                    }}
                </dd>
                <dt class="text-stone-500">Maximum guests</dt>
                <dd class="text-right">{{ room.maxGuests }}</dd>
            </dl>
            <p class="mt-4 text-sm text-stone-500">
                Availability and the final stay price depend on your dates.
            </p>
        </section>

        <form
            v-if="room && !isLoading && !errorMessage"
            class="mt-8 space-y-5"
            novalidate
            @submit.prevent="submitForm"
            @input="submitted = false"
        >
            <h2 class="text-xl font-semibold">Guest information</h2>

            <div>
                <label for="full-name" class="block font-medium"> Full name </label>

                <input
                    id="full-name"
                    v-model.trim="form.fullName"
                    name="fullName"
                    type="text"
                    autocomplete="name"
                    required
                    :aria-invalid="Boolean(errors.fullName)"
                    aria-describedby="full-name-error"
                    class="mt-2 w-full rounded border bg-white px-4 py-2"
                />

                <p id="full-name-error" class="mt-1 text-sm text-red-700">
                    {{ errors.fullName }}
                </p>
            </div>

            <div>
                <label for="email" class="block font-medium"> Email address </label>

                <input
                    id="email"
                    v-model.trim="form.email"
                    name="email"
                    type="email"
                    autocomplete="email"
                    required
                    :aria-invalid="Boolean(errors.email)"
                    aria-describedby="email-error"
                    class="mt-2 w-full rounded border bg-white px-4 py-2"
                />

                <p id="email-error" class="mt-1 text-sm text-red-700">
                    {{ errors.email }}
                </p>
            </div>

            <button type="submit" class="rounded bg-emerald-900 px-5 py-3 text-white">
                Validate information
            </button>

            <p v-if="submitted" role="status" class="text-emerald-800">
                Form validation passed. No booking has been created.
            </p>
        </form>
    </main>
</template>
