<script setup lang="ts">
import { ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import StaffShell from '../../components/layout/StaffShell.vue';
import { useStaffSession } from '../../stores/staff-session';
import type { StaffIdentity } from '../../services/staff-api';

const session = useStaffSession();
const router = useRouter();
const identity = ref<StaffIdentity | null>(null);
const loading = ref(false);
const error = ref('');

async function checkIdentity(): Promise<void> {
    if (loading.value) return;
    identity.value = null;
    loading.value = true;
    error.value = '';
    try {
        const current = await session.profile();
        if (current && session.authenticated) identity.value = current;
    } catch (failure: unknown) {
        error.value =
            failure instanceof Error ? failure.message : 'We could not verify your staff access.';
    } finally {
        loading.value = false;
    }
}

watch(
    () => session.state.status,
    (status) => {
        if (status === 'anonymous' || status === 'uncertain') {
            identity.value = null;
            void router.replace({ name: 'staff-login' });
        } else if (status === 'authenticated') {
            void checkIdentity();
        } else {
            identity.value = null;
        }
    },
    { immediate: true },
);
</script>

<template>
    <StaffShell>
        <main id="main-content" class="staff-home page-width">
            <header class="staff-welcome">
                <p class="eyebrow">THE SEREIN WORKSPACE</p>
                <h1>A good day<br />starts <em>here.</em></h1>
                <p>Your staff session is ready. Let’s make every stay thoughtful.</p>
            </header>
            <div v-if="loading || session.busy" class="staff-session-loading" role="status">
                <span class="loading-spinner"></span>Verifying your staff access…
            </div>
            <section v-else-if="error" class="staff-session-card" role="alert">
                <h2>A small pause.</h2>
                <p>{{ error }}</p>
                <button class="button button-dark" @click="checkIdentity">Try again</button>
            </section>
            <section
                v-else-if="identity"
                class="staff-session-card"
                aria-labelledby="staff-identity-title"
            >
                <div class="staff-session-card-heading">
                    <div>
                        <p class="eyebrow">SIGNED IN</p>
                        <h2 id="staff-identity-title">Your staff account.</h2>
                    </div>
                    <span class="staff-role-badge">{{
                        identity.role === 'ADMIN' ? 'Administrator' : 'Receptionist'
                    }}</span>
                </div>
                <dl class="room-facts">
                    <div>
                        <dt>Email</dt>
                        <dd>{{ identity.normalizedEmail }}</dd>
                    </div>
                    <div>
                        <dt>Account status</dt>
                        <dd>Active · verified by the server</dd>
                    </div>
                </dl>
                <p>
                    {{
                        identity.role === 'ADMIN'
                            ? 'Your role is designated for catalogue, daily rate, inventory and booking management.'
                            : 'Your role is designated for booking operations. Catalogue, rates and inventory are reserved for administrators.'
                    }}
                </p>
                <div class="staff-next-step">
                    <template v-if="identity.role === 'ADMIN'"
                        ><p class="eyebrow">YOUR CATALOGUE</p>
                        <h3>Every room, thoughtfully kept.</h3>
                        <p>
                            Create, edit and publish room types. Daily rates and inventory are
                            managed separately.
                        </p>
                        <RouterLink class="button button-dark" :to="{ name: 'staff-room-types' }"
                            >Manage room types</RouterLink
                        ></template
                    >
                </div>
                <div class="staff-next-step">
                    <p class="eyebrow">THE ARRIVALS BOOK</p>
                    <h3>A place for every stay.</h3>
                    <p>
                        Find bookings by arrival, status or reference. Review guest details and
                        accepted prices.
                    </p>
                    <RouterLink class="button button-dark" :to="{ name: 'staff-bookings' }"
                        >View bookings</RouterLink
                    >
                </div>
                <button
                    class="text-link"
                    :disabled="loading || session.busy"
                    @click="checkIdentity"
                >
                    Check staff access again
                </button>
            </section>
        </main>
    </StaffShell>
</template>
