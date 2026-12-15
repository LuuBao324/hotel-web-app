<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { courtyardImage } from '../../content/hotel';
</script>

<template>
    <main id="main-content" class="hotel-guide page-width">
        <header class="guide-header">
            <h1>At the hotel</h1>
            <nav aria-label="Hotel guide sections">
                <RouterLink :to="{ hash: '#courtyard' }">Courtyard &amp; pool</RouterLink>
                <RouterLink :to="{ hash: '#arrival' }">Before you arrive</RouterLink>
                <RouterLink :to="{ hash: '#neighbourhood' }">The neighbourhood</RouterLink>
            </nav>
        </header>
        <section id="courtyard" class="courtyard-guide">
            <img
                :src="courtyardImage.src"
                :srcset="courtyardImage.srcset"
                sizes="(max-width: 700px) 100vw, 65vw"
                alt="Palm-lined courtyard and pool terrace"
                width="1536"
                :height="courtyardImage.height"
                decoding="async"
            />
            <div>
                <h2>Courtyard &amp; pool</h2>
                <p>Take a break under the palms between outings in the city.</p>
            </div>
        </section>
        <section id="arrival" class="arrival-guide" aria-labelledby="arrival-title">
            <div>
                <h2 id="arrival-title">Before you arrive</h2>
                <p>Open your reservation to check what you booked and what is due.</p>
            </div>
            <div>
                <details>
                    <summary>Where are my dates and payment details?</summary>
                    <p>
                        Use your confirmation email or open your reservations to review your dates
                        and payment choice.
                    </p>
                    <RouterLink class="text-link" :to="{ name: 'my-reservations' }"
                        >My reservations</RouterLink
                    >
                </details>
                <details>
                    <summary>What if I cannot find the confirmation email?</summary>
                    <p>Request a verification code using the email address from your booking.</p>
                    <RouterLink class="text-link" :to="{ name: 'booking-email' }"
                        >Find a booking</RouterLink
                    >
                </details>
                <details>
                    <summary>Where can I check cancellation terms?</summary>
                    <p>Open your reservation for the terms that apply to your stay.</p>
                    <RouterLink class="text-link" :to="{ name: 'my-reservations' }"
                        >Review my reservation</RouterLink
                    >
                </details>
            </div>
        </section>
        <section id="neighbourhood" class="neighbourhood-guide">
            <h2>The neighbourhood</h2>
            <p>
                Browse Bến Thành Market in the morning, walk through the city centre and stop for a
                Vietnamese coffee.
            </p>
            <RouterLink class="button button-dark" :to="{ name: 'home', hash: '#plan-stay' }"
                >Find your stay</RouterLink
            >
        </section>
    </main>
</template>

<style scoped>
.hotel-guide {
    padding-block: clamp(2rem, 5vw, 4rem);
}
.guide-header h1 {
    font-size: clamp(2.5rem, 5vw, 4.25rem);
    line-height: 1.1;
    margin-bottom: 0.65rem;
}
.guide-header nav {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1.5rem;
    padding-block: 0.75rem;
}
.guide-header nav a {
    text-decoration: underline;
    text-underline-offset: 0.25em;
}
.courtyard-guide,
.arrival-guide {
    display: grid;
    align-items: center;
    gap: clamp(1rem, 4vw, 3rem);
    margin-top: 2rem;
}
.courtyard-guide {
    grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr);
}
.courtyard-guide img {
    width: 100%;
    aspect-ratio: 16 / 10;
    object-fit: cover;
    border-radius: 0.75rem;
}
.hotel-guide h2 {
    font-size: clamp(1.8rem, 3.5vw, 2.8rem);
    margin-bottom: 0.5rem;
}
.arrival-guide {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr);
    align-items: start;
    border-top: 1px solid var(--line);
    padding-block: 2rem;
}
.arrival-guide details {
    padding: 0.8rem 0;
    border-bottom: 1px solid var(--line);
}
.arrival-guide summary {
    cursor: pointer;
    font-weight: 600;
}
.arrival-guide details p,
.arrival-guide details a {
    margin-top: 0.65rem;
}
.arrival-guide details a {
    display: inline-block;
}
.neighbourhood-guide {
    padding: clamp(1.25rem, 4vw, 3rem);
    border-radius: 0.75rem;
    background: #eef0e8;
}
.neighbourhood-guide .button {
    margin-top: 1rem;
}
@media (max-width: 700px) {
    .courtyard-guide,
    .arrival-guide {
        grid-template-columns: minmax(0, 1fr);
    }
}
</style>
