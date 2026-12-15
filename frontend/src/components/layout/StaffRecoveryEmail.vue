<script setup lang="ts">
import { nextTick, ref } from 'vue';
import {
    requestStaffEmailReset,
    requestStaffRecoveryEmailVerification,
    resetStaffPasswordByEmail,
    verifyStaffRecoveryEmail,
} from '../../services/staff-api';
import { useStaffSession } from '../../stores/staff-session';

const props = defineProps<{ verify?: boolean }>();
const session = useStaffSession();
const email = ref('');
const code = ref('');
const password = ref('');
const confirmation = ref('');
const codeField = ref<HTMLInputElement | null>(null);
const sent = ref(false);
const done = ref(false);
const busy = ref(false);
const message = ref('');
const error = ref('');

async function send() {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    message.value = '';
    try {
        if (props.verify) {
            const queued = await session.authorized(requestStaffRecoveryEmailVerification);
            if (!queued) {
                done.value = true;
                message.value = 'Your recovery email is already verified.';
                return;
            }
        } else {
            await requestStaffEmailReset(email.value.trim());
        }
        sent.value = true;
        code.value = '';
        message.value = props.verify
            ? 'Check your work mailbox for the verification code.'
            : 'If this account has a verified work email, a reset code will be sent.';
        await nextTick();
        codeField.value?.focus();
    } catch (failure) {
        error.value = failure instanceof Error ? failure.message : 'Could not request a code.';
    } finally {
        busy.value = false;
    }
}

async function confirm() {
    if (busy.value) return;
    error.value = '';
    if (!props.verify && password.value !== confirmation.value) {
        error.value = 'Repeat the new password exactly.';
        return;
    }
    busy.value = true;
    try {
        if (props.verify)
            await session.authorized((token) => verifyStaffRecoveryEmail(token, code.value));
        else await resetStaffPasswordByEmail(email.value.trim(), code.value, password.value);
        done.value = true;
        code.value = '';
        message.value = props.verify
            ? 'Recovery email verified. You can now reset your password from staff sign-in.'
            : 'Password changed. Sign in with your new password.';
    } catch (failure) {
        error.value = failure instanceof Error ? failure.message : 'Could not confirm the code.';
    } finally {
        password.value = '';
        confirmation.value = '';
        busy.value = false;
    }
}
</script>

<template>
    <details class="manage-panel">
        <summary>{{ verify ? 'Verify recovery email' : 'Forgot password?' }}</summary>
        <p v-if="verify && !done">
            Verify your work email once to enable self-service password reset.
        </p>
        <form v-if="!sent && !done" class="guest-fields" @submit.prevent="send">
            <label v-if="!verify">
                Work email
                <input v-model="email" type="email" autocomplete="email" maxlength="254" required />
            </label>
            <button type="submit" class="button button-dark" :disabled="busy">
                {{ busy ? 'Requesting…' : 'Send code' }}
            </button>
        </form>
        <form v-if="sent && !done" class="guest-fields" @submit.prevent="confirm">
            <label>
                {{ verify ? 'Email verification code' : 'Password reset code' }}
                <input
                    ref="codeField"
                    v-model.trim="code"
                    inputmode="numeric"
                    autocomplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxlength="6"
                    required
                />
            </label>
            <template v-if="!verify">
                <label>
                    New password
                    <input
                        v-model="password"
                        type="password"
                        minlength="12"
                        maxlength="128"
                        autocomplete="new-password"
                        required
                    />
                </label>
                <label>
                    Confirm new password
                    <input
                        v-model="confirmation"
                        type="password"
                        minlength="12"
                        maxlength="128"
                        autocomplete="new-password"
                        required
                    />
                </label>
            </template>
            <button type="submit" class="button button-dark" :disabled="busy">
                {{ verify ? 'Verify email' : 'Reset password' }}
            </button>
            <button type="button" class="text-link" :disabled="busy" @click="send">
                Send a new code
            </button>
            <button
                v-if="!verify"
                type="button"
                class="text-link"
                :disabled="busy"
                @click="
                    sent = false;
                    code = '';
                    password = '';
                    confirmation = '';
                    message = '';
                    error = '';
                "
            >
                Change email
            </button>
        </form>
        <p v-if="message" role="status">{{ message }}</p>
        <p v-if="error" role="alert">{{ error }}</p>
    </details>
</template>
