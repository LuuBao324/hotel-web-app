<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import EmailCodeInput from '../../components/ui/EmailCodeInput.vue';
import ManageBookingView from './ManageBookingView.vue';
import type { GuestAccess } from '../../services/guest-booking-api';
import {
    takeViewToken,
    readView,
    requestCode,
    exchangeCode,
    emailReservations,
    emailReservationAccess,
    type EmailStay,
} from '../../services/booking-email';
import { formatDate } from '../../utils/stay';

const props = defineProps<{ accountEntry?: boolean }>();
const viewToken = props.accountEntry ? null : takeViewToken();
const email = ref(''),
    code = ref(''),
    challenge = ref(''),
    error = ref('');
const busy = ref(false),
    verified = ref(false);
const stay = ref<EmailStay>(),
    rows = ref<EmailStay[]>([]);
const credentials = ref<GuestAccess>();
const codeInput = ref<InstanceType<typeof EmailCodeInput>>();
let recoveryToken = '';
async function run(work: () => Promise<void>) {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
        await work();
    } catch (e) {
        error.value = e instanceof Error ? e.message : 'Could not complete this request.';
    } finally {
        busy.value = false;
    }
}
async function send() {
    await run(async () => {
        challenge.value = await requestCode(
            viewToken && stay.value ? { viewToken } : { email: email.value },
        );
        code.value = '';
    });
    await nextTick();
    codeInput.value?.focus();
}
async function verify() {
    if (code.value.length !== 6 && !recoveryToken) return;
    await run(async () => {
        if (!recoveryToken) recoveryToken = await exchangeCode(challenge.value, code.value);
        if (stay.value)
            credentials.value = await emailReservationAccess(recoveryToken, stay.value.id);
        else rows.value = await emailReservations(recoveryToken);
        verified.value = true;
    });
}
function open(id: string) {
    return run(async () => {
        credentials.value = await emailReservationAccess(recoveryToken, id);
    });
}
function restart() {
    credentials.value = undefined;
    rows.value = [];
    recoveryToken = '';
    verified.value = false;
    challenge.value = '';
    code.value = '';
    error.value = '';
}
onMounted(() => {
    if (viewToken)
        void run(async () => {
            stay.value = await readView(viewToken);
        });
});
</script>
<template>
    <ManageBookingView
        v-if="credentials"
        :recovered-access="credentials"
        @close-recovered="credentials = undefined"
    />
    <main v-else id="main-content" class="manage-page page-width">
        <header class="manage-heading">
            <h1>{{ stay || (viewToken && busy) ? 'Your reservation' : 'My reservations' }}</h1>
        </header>
        <section class="manage-panel" :aria-busy="busy">
            <p v-if="error" role="alert">{{ error }}</p>
            <p v-if="busy" role="status">Please wait…</p>
            <template v-if="stay">
                <h2>{{ stay.roomNameSnapshot }}</h2>
                <p>{{ stay.reference }} · {{ stay.status.replaceAll('_', ' ').toLowerCase() }}</p>
                <p>{{ formatDate(stay.checkIn) }} – {{ formatDate(stay.checkOut) }}</p>
                <p>{{ new Intl.NumberFormat('en-GB').format(BigInt(stay.totalVnd)) }} VND</p>
                <RouterLink
                    v-if="stay.owned"
                    class="button button-dark"
                    :to="{ name: 'owned-reservation', params: { id: stay.id } }"
                    >Manage reservation</RouterLink
                >
                <button
                    v-else-if="verified || stay.verified"
                    type="button"
                    class="button button-dark"
                    :disabled="busy"
                    @click="open(stay.id)"
                >
                    Manage reservation
                </button>
                <button
                    v-else-if="!challenge"
                    type="button"
                    class="button button-dark"
                    :disabled="busy"
                    @click="send"
                >
                    Email me a code to manage this booking
                </button>
            </template>
            <template v-else-if="verified">
                <p v-if="!rows.length">There are no bookings for this address.</p>
                <article v-for="row in rows" :key="row.id" class="checkout-policy">
                    <h2>{{ row.roomNameSnapshot }}</h2>
                    <p>
                        {{ row.reference }} · {{ formatDate(row.checkIn) }} –
                        {{ formatDate(row.checkOut) }}
                    </p>
                    <button type="button" class="text-link" :disabled="busy" @click="open(row.id)">
                        Manage reservation
                    </button>
                </article>
            </template>
            <form v-else-if="!challenge && !busy" @submit.prevent="send">
                <p>Use the email address on your booking to receive a verification code.</p>
                <div class="guest-fields">
                    <label
                        >Email address<input
                            v-model="email"
                            type="email"
                            autocomplete="email"
                            required
                            maxlength="254"
                    /></label>
                </div>
                <button class="button button-dark" type="submit">Send a code</button>
            </form>
            <form v-if="challenge && !verified" class="email-code-form" @submit.prevent="verify">
                <EmailCodeInput ref="codeInput" v-model="code" :disabled="busy" />
                <button
                    class="button button-dark"
                    :disabled="busy || code.length !== 6"
                    type="submit"
                >
                    Verify code
                </button>
            </form>
            <button
                v-if="challenge || verified"
                class="text-link"
                type="button"
                :disabled="busy"
                @click="restart"
            >
                Start again
            </button>
            <div v-if="accountEntry && !challenge && !verified" class="email-account-option">
                <slot name="account" />
            </div>
            <RouterLink v-if="!accountEntry" class="text-link" to="/my-reservations">
                My reservations
            </RouterLink>
        </section>
    </main>
</template>

<style scoped>
.email-code-form {
    display: grid;
    gap: 1.25rem;
    margin: 1.5rem 0;
    justify-items: start;
}

.email-code-form > fieldset {
    width: 100%;
}

.email-account-option:not(:empty) {
    margin-top: 1.5rem;
}
</style>
