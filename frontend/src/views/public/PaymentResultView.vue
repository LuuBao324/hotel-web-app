<script setup lang="ts">
import { RouterLink } from 'vue-router';
</script>
<template>
    <main id="main-content" class="manage-page page-width">
        <section class="manage-panel">
            <p class="eyebrow">VNPAY SANDBOX</p>
            <h1>Check your payment status.</h1>
            <p>You returned from the test checkout. This page does not confirm a payment.</p>
            <p>
                Return to your original verified booking tab and select “Refresh payment status”.
                The server records a sandbox result only after verifying the provider notification.
            </p>
            <p>
                If you closed that tab, verify your booking access again. Sandbox transactions are
                separate from real funds recorded at the hotel.
            </p>
            <RouterLink class="button button-dark" to="/manage-booking"
                >Open your booking</RouterLink
            >
        </section>
    </main>
</template>
