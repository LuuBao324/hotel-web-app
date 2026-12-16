<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import StaffRecovery from '../../components/layout/StaffRecovery.vue';
import StaffActivation from '../../components/layout/StaffActivation.vue';
import StaffRecoveryEmail from '../../components/layout/StaffRecoveryEmail.vue';
import { useStaffSession } from '../../stores/staff-session';
import { courtyardImage } from '../../content/hotel';

const session = useStaffSession();
const router = useRouter();
const form = reactive({ email: '', password: '' });
const showPassword = ref(false);
const submitting = ref(false);
const passwordChanged = window.history.state?.passwordChanged === true;
watch(
    () => session.authenticated,
    (authenticated) => {
        if (authenticated) void router.replace({ name: 'staff-home' });
    },
    { immediate: true },
);

async function signIn(): Promise<void> {
    if (submitting.value || session.busy) return;
    submitting.value = true;
    try {
        await session.login(form.email.trim().toLowerCase(), form.password);
    } finally {
        form.password = '';
        showPassword.value = false;
        submitting.value = false;
    }
}
</script>

<template>
    <StaffShell>
        <main id="main-content" class="staff-login-layout">
            <section class="staff-login-story" aria-labelledby="staff-story-title">
                <img
                    :src="courtyardImage.src"
                    :srcset="courtyardImage.srcset"
                    sizes="(max-width: 650px) 100vw, 53vw"
                    alt="The quiet tropical courtyard at the fictional Serein hotel"
                    width="1536"
                    height="1024"
                    fetchpriority="high"
                />
                <div>
                    <p class="eyebrow">THE PEOPLE BEHIND THE STAY</p>
                    <h1 id="staff-story-title">A thoughtful stay<br />starts <em>with you.</em></h1>
                </div>
            </section>
            <section class="staff-login-form" aria-labelledby="staff-login-title">
                <p class="eyebrow">WELCOME BACK</p>
                <h2 id="staff-login-title">Staff sign in.</h2>
                <p>Sign in with your hotel staff account.</p>
                <p v-if="passwordChanged" role="status">
                    Password changed. Sign in with your new password.
                </p>
                <div
                    v-if="session.state.message"
                    class="staff-message"
                    :class="{ 'staff-message-error': session.state.status === 'uncertain' }"
                    role="alert"
                >
                    {{ session.state.message }}
                </div>
                <div v-if="session.state.pendingLogout" class="staff-signout-retry">
                    <p>Sign-out has not been confirmed by the server.</p>
                    <button
                        class="button button-dark"
                        :disabled="session.busy"
                        @click="session.logout()"
                    >
                        Retry sign out
                    </button>
                </div>
                <form v-else @submit.prevent="signIn">
                    <div class="guest-fields">
                        <label
                            >Staff email<input
                                v-model="form.email"
                                type="email"
                                name="email"
                                autocomplete="username"
                                maxlength="254"
                                required
                                :disabled="submitting || session.busy"
                        /></label>
                        <label
                            >Password<span class="staff-password-field"
                                ><input
                                    v-model="form.password"
                                    :type="showPassword ? 'text' : 'password'"
                                    name="password"
                                    aria-label="Password"
                                    autocomplete="current-password"
                                    maxlength="128"
                                    required
                                    :disabled="submitting || session.busy"
                                /><button
                                    type="button"
                                    :aria-pressed="showPassword"
                                    :aria-label="showPassword ? 'Hide password' : 'Show password'"
                                    @click="showPassword = !showPassword"
                                >
                                    {{ showPassword ? 'Hide' : 'Show' }}
                                </button></span
                            ></label
                        >
                    </div>
                    <button
                        class="button button-dark staff-submit"
                        type="submit"
                        :disabled="submitting || session.busy"
                    >
                        <span
                            v-if="submitting || session.busy"
                            class="loading-spinner"
                            aria-hidden="true"
                        ></span
                        >{{
                            submitting || session.busy
                                ? 'Checking your session…'
                                : 'Sign in to workspace'
                        }}
                    </button>
                </form>
                <StaffActivation v-if="!session.state.pendingLogout" />
                <StaffRecoveryEmail v-if="!session.state.pendingLogout" />
                <StaffRecovery v-if="!session.state.pendingLogout" />
                <p class="staff-login-help">Accounts are provided by the hotel administrator.</p>
            </section>
        </main>
    </StaffShell>
</template>
