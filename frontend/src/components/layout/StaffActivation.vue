<script setup lang="ts">
import { reactive, ref } from 'vue';
import { activateStaffEmployee } from '../../services/staff-api';

const form = reactive({ email: '', invitationCode: '', emailCode: '', newPassword: '' });
const busy = ref(false);
const complete = ref(false);
const error = ref('');

async function submit() {
    if (busy.value || complete.value) return;
    busy.value = true;
    error.value = '';
    try {
        await activateStaffEmployee({ ...form, email: form.email.trim() });
        complete.value = true;
        form.invitationCode = '';
        form.emailCode = '';
    } catch (failure) {
        error.value =
            failure instanceof Error ? failure.message : 'Could not activate this account.';
    } finally {
        form.newPassword = '';
        busy.value = false;
    }
}
</script>

<template>
    <details class="activation">
        <summary>Activate staff account</summary>
        <p v-if="complete" role="status">Your account is active. Use the sign-in form above.</p>
        <form v-else @submit.prevent="submit">
            <fieldset class="guest-fields" :disabled="busy">
                <label
                    >Work email<input
                        v-model="form.email"
                        type="email"
                        autocomplete="username"
                        maxlength="254"
                        required
                /></label>
                <label
                    >Invitation code from your administrator<input
                        v-model="form.invitationCode"
                        autocapitalize="characters"
                        minlength="8"
                        maxlength="8"
                        required
                /></label>
                <label
                    >Work-email code<input
                        v-model="form.emailCode"
                        inputmode="numeric"
                        autocomplete="one-time-code"
                        pattern="[0-9]{6}"
                        maxlength="6"
                        required
                /></label>
                <label
                    >New password<input
                        v-model="form.newPassword"
                        type="password"
                        autocomplete="new-password"
                        minlength="12"
                        maxlength="128"
                        required
                    /><small>Use at least 12 characters.</small></label
                >
                <button type="submit" class="button button-dark">
                    {{ busy ? 'Activating…' : 'Activate account' }}
                </button>
            </fieldset>
            <p v-if="error" role="alert">{{ error }}</p>
        </form>
    </details>
</template>

<style scoped>
.activation {
    margin-top: 1rem;
}
.activation summary {
    color: var(--forest);
    cursor: pointer;
}
.activation fieldset {
    margin-block: 0.75rem;
}
</style>
