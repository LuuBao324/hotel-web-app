<script setup lang="ts">
import { onScopeDispose, reactive, ref } from 'vue';
import { inviteStaffEmployee, type StaffIdentity } from '../../services/staff-api';
import { useStaffSession } from '../../stores/staff-session';

const emit = defineEmits<{ invited: [] }>();
const session = useStaffSession();
const actorId = session.state.staff?.id;
const form = reactive({
    displayName: '',
    email: '',
    role: 'RECEPTIONIST' as StaffIdentity['role'],
    currentPassword: '',
});
const receipt = ref<Awaited<ReturnType<typeof inviteStaffEmployee>> | null>(null);
const busy = ref(false);
const error = ref('');
let alive = true;
onScopeDispose(() => {
    alive = false;
});

async function submit() {
    if (busy.value) return;
    busy.value = true;
    receipt.value = null;
    error.value = '';
    try {
        const result = await session.authorized((token) =>
            inviteStaffEmployee(token, { ...form, email: form.email.trim() }),
        );
        if (alive && session.state.staff?.id === actorId && session.state.staff?.role === 'ADMIN') {
            receipt.value = result;
            emit('invited');
        }
    } catch (failure) {
        if (alive)
            error.value =
                failure instanceof Error ? failure.message : 'Could not invite the employee.';
    } finally {
        form.currentPassword = '';
        busy.value = false;
    }
}
function expiry(value: string) {
    return new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Ho_Chi_Minh',
    }).format(new Date(value));
}
</script>

<template>
    <details class="staff-invitation">
        <summary>Invite employee</summary>
        <p>
            Use the work email again to reissue a pending invitation. The latest invitation replaces
            both previous codes.
        </p>
        <form @submit.prevent="submit">
            <fieldset class="guest-fields" :disabled="busy">
                <label
                    >Full name<input
                        v-model="form.displayName"
                        autocomplete="off"
                        maxlength="120"
                        required
                /></label>
                <label
                    >Work email<input
                        v-model="form.email"
                        type="email"
                        autocomplete="off"
                        maxlength="254"
                        required
                /></label>
                <label
                    >Role<select v-model="form.role">
                        <option value="RECEPTIONIST">Receptionist</option>
                        <option value="ADMIN">Administrator</option>
                    </select></label
                >
                <label
                    >Your current password<input
                        v-model="form.currentPassword"
                        type="password"
                        autocomplete="current-password"
                        maxlength="128"
                        required
                /></label>
                <button type="submit" class="button button-dark">
                    {{ busy ? 'Sending…' : 'Send invitation' }}
                </button>
            </fieldset>
        </form>
        <p v-if="error" role="alert">{{ error }}</p>
        <div v-if="receipt" class="invitation-receipt" role="status">
            <p>
                Work-email code sent to {{ receipt.email }}. Share this invitation code privately.
            </p>
            <strong>{{ receipt.invitationCode }}</strong>
            <p>Expires {{ expiry(receipt.expiresAt) }} (hotel time).</p>
            <button type="button" class="button button-outline" @click="receipt = null">
                Hide invitation code
            </button>
        </div>
    </details>
</template>

<style scoped>
.staff-invitation {
    margin-bottom: 1.5rem;
    padding: 1rem;
    border: 1px solid #d7ddd4;
    background: white;
}
.staff-invitation summary {
    font-weight: 600;
    cursor: pointer;
}
.staff-invitation p {
    margin-block: 0.7rem;
    overflow-wrap: anywhere;
}
.staff-invitation fieldset {
    margin-block: 1rem;
}
.staff-invitation select {
    background: white;
    border: 1px solid #9aa397;
    padding: 0.6rem;
    width: 100%;
}
.invitation-receipt strong {
    font-family: monospace;
    letter-spacing: 0.15em;
    font-size: 1.25rem;
}
</style>
