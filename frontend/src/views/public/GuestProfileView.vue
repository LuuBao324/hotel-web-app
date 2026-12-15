<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { guestSession, saveGuestProfile, type GuestProfile } from '../../services/guest-account';

const router = useRouter();
const profile = ref<GuestProfile>();
const name = ref('');
const phone = ref('');
const busy = ref(true);
const error = ref('');
const saved = ref(false);

async function load() {
    busy.value = true;
    error.value = '';
    try {
        const { guest } = await guestSession();
        if (!guest) {
            await router.replace({ name: 'guest-sign-in', query: { next: '/account/profile' } });
            return;
        }
        profile.value = guest;
        name.value = guest.name;
        phone.value = guest.phone;
    } catch (failure) {
        error.value = failure instanceof Error ? failure.message : 'Unable to load your profile.';
    } finally {
        busy.value = false;
    }
}

async function save() {
    if (busy.value || !profile.value) return;
    busy.value = true;
    error.value = '';
    saved.value = false;
    try {
        const updated = await saveGuestProfile(name.value, phone.value);
        profile.value = updated;
        name.value = updated.name;
        phone.value = updated.phone;
        saved.value = true;
    } catch (failure) {
        error.value = failure instanceof Error ? failure.message : 'Unable to save your profile.';
    } finally {
        busy.value = false;
    }
}
onMounted(load);
</script>

<template>
    <main id="main-content" class="manage-page page-width profile-page">
        <header class="manage-heading">
            <h1>Guest profile</h1>
            <p>Save contact details to fill in your next reservation.</p>
        </header>
        <section class="manage-panel" :aria-busy="busy" aria-label="Contact information">
            <p v-if="error" role="alert">{{ error }}</p>
            <p v-if="!profile && busy" role="status">Loading your profile…</p>
            <button
                v-if="!profile && error"
                type="button"
                class="button button-outline"
                @click="load"
            >
                Try again
            </button>
            <form v-if="profile" class="guest-fields" @submit.prevent="save" @input="saved = false">
                <label>Verified email <input type="email" :value="profile.email" readonly /></label>
                <label
                    >Full name
                    <input
                        v-model="name"
                        autocomplete="name"
                        required
                        maxlength="120"
                        :disabled="busy"
                /></label>
                <label
                    >Phone number (optional)
                    <input
                        v-model="phone"
                        type="tel"
                        autocomplete="tel"
                        maxlength="32"
                        :disabled="busy"
                /></label>
                <div class="profile-actions">
                    <button class="button button-dark" type="submit" :disabled="busy">
                        {{ busy ? 'Saving…' : 'Save profile' }}
                    </button>
                    <RouterLink class="button button-outline" :to="{ name: 'my-reservations' }">
                        My reservations
                    </RouterLink>
                    <p v-if="saved" role="status">Your profile has been saved.</p>
                </div>
            </form>
        </section>
    </main>
</template>

<style scoped>
.profile-page {
    max-width: 52rem;
}
.profile-page .guest-fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
}
.profile-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
}
</style>
