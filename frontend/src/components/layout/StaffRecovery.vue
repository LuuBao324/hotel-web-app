<script setup lang="ts">
import { ref } from 'vue';
import { issueStaffRecovery, redeemStaffRecovery } from '../../services/staff-api';
import { useStaffSession } from '../../stores/staff-session';

const props = defineProps<{ issue?: boolean }>();
const session = useStaffSession();
const email = ref('');
const code = ref('');
const password = ref('');
const confirmation = ref('');
const issued = ref('');
const message = ref('');
const error = ref('');
const busy = ref(false);

async function submit() {
    if (busy.value) return;
    message.value = '';
    error.value = '';
    issued.value = '';
    if (!props.issue && password.value !== confirmation.value) {
        error.value = 'Repeat the new password exactly.';
        return;
    }
    busy.value = true;
    try {
        if (props.issue) {
            const accountId = session.state.staff?.id;
            const generated = await session.authorized((token) =>
                issueStaffRecovery(token, email.value.trim(), password.value),
            );
            if (session.state.staff?.id === accountId) issued.value = generated;
        } else {
            await redeemStaffRecovery(code.value.trim(), password.value);
            code.value = '';
            message.value =
                'Password reset. Close this section and sign in with your new password.';
        }
    } catch (failure) {
        error.value =
            failure instanceof Error ? failure.message : 'Could not complete password recovery.';
    } finally {
        password.value = '';
        confirmation.value = '';
        busy.value = false;
    }
}
</script>

<template>
    <details
        class="manage-panel"
        @toggle="
            (event) => {
                if (!(event.currentTarget as HTMLDetailsElement).open) {
                    issued = '';
                    password = '';
                    confirmation = '';
                    code = '';
                }
            }
        "
    >
        <summary>{{ issue ? 'Recover staff password' : 'Use an existing recovery code' }}</summary>
        <p v-if="issue">
            Confirm your password and give the code directly to the staff member. It expires in 15
            minutes.
        </p>
        <p v-else>Enter a recovery code previously issued by an administrator.</p>
        <form class="guest-fields" @submit.prevent="submit">
            <fieldset :disabled="busy" class="guest-fields">
                <label v-if="issue"
                    >Staff email<input v-model="email" type="email" required maxlength="254"
                /></label>
                <label v-else
                    >Recovery code<input
                        v-model="code"
                        required
                        maxlength="47"
                        autocomplete="off"
                        spellcheck="false"
                /></label>
                <label
                    >{{ issue ? 'Your current password' : 'New password' }}
                    <input
                        v-model="password"
                        type="password"
                        required
                        :minlength="issue ? 1 : 12"
                        maxlength="128"
                        :autocomplete="issue ? 'current-password' : 'new-password'"
                    />
                </label>
                <label v-if="!issue"
                    >Confirm new password<input
                        v-model="confirmation"
                        type="password"
                        required
                        minlength="12"
                        maxlength="128"
                        autocomplete="new-password"
                /></label>
                <button class="button button-dark" type="submit">
                    {{ issue ? 'Generate recovery code' : 'Reset password' }}
                </button>
            </fieldset>
        </form>
        <label v-if="issued"
            >One-time recovery code
            <input :value="issued" readonly @focus="($event.target as HTMLInputElement).select()"
        /></label>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-if="message" role="status">{{ message }}</p>
    </details>
</template>
