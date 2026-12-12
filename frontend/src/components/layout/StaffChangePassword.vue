<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useStaffSession } from '../../stores/staff-session';
import { changeStaffPassword, StaffApiError } from '../../services/staff-api';

const session = useStaffSession();
const router = useRouter();
const current = ref('');
const next = ref('');
const confirmation = ref('');
const error = ref('');
const busy = ref(false);

async function submit() {
    if (busy.value || session.state.staff?.role !== 'ADMIN') return;
    error.value = '';
    if (next.value !== confirmation.value || current.value === next.value) {
        error.value = 'Enter a different new password and repeat it exactly.';
        return;
    }
    const accountId = session.state.staff.id;
    busy.value = true;
    try {
        await session.authorized((token) => changeStaffPassword(token, current.value, next.value));
        if (session.state.staff?.id === accountId) {
            await session.logout();
            await router.replace({ name: 'staff-login', state: { passwordChanged: true } });
        }
    } catch (failure) {
        error.value =
            failure instanceof StaffApiError && failure.status !== 0 && failure.status < 500
                ? failure.message
                : 'Could not confirm the change. Sign out and try signing in with your new password.';
    } finally {
        current.value = '';
        next.value = '';
        confirmation.value = '';
        busy.value = false;
    }
}
</script>

<template>
    <details class="manage-panel">
        <summary>Change password</summary>
        <p>Changing your password signs you out. Use the new password to sign in again.</p>
        <form class="guest-fields" @submit.prevent="submit">
            <label
                >Current password
                <input
                    v-model="current"
                    type="password"
                    autocomplete="current-password"
                    required
                    maxlength="128"
                    :disabled="busy"
                />
            </label>
            <label
                >New password
                <input
                    v-model="next"
                    type="password"
                    autocomplete="new-password"
                    required
                    minlength="12"
                    maxlength="128"
                    :disabled="busy"
                />
            </label>
            <label
                >Confirm new password
                <input
                    v-model="confirmation"
                    type="password"
                    autocomplete="new-password"
                    required
                    minlength="12"
                    maxlength="128"
                    :disabled="busy"
                />
            </label>
            <p v-if="error" role="alert">{{ error }}</p>
            <button class="button button-dark" :disabled="busy">
                {{ busy ? 'Changing password…' : 'Save password' }}
            </button>
        </form>
    </details>
</template>
