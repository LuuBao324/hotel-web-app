<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { courtyardImage, roomImage } from '../../content/hotel';

const pictures = [
    {
        ...courtyardImage,
        alt: 'Palm-lined courtyard and pool terrace',
        caption: 'The pool courtyard',
    },
    {
        ...roomImage('Deluxe'),
        alt: 'A guest room with a bed and seating area',
        caption: 'Guest rooms',
    },
];
</script>

<template>
    <main id="main-content" class="hotel-guide page-width">
        <header>
            <h1>At the hotel</h1>
            <p>Explore the courtyard and guest rooms, and find what you need before arrival.</p>
        </header>
        <div class="guide-gallery">
            <figure v-for="picture in pictures" :key="picture.src">
                <img
                    :src="picture.src"
                    :srcset="picture.srcset"
                    sizes="(max-width: 640px) 100vw, 50vw"
                    :alt="picture.alt"
                    width="1536"
                    :height="picture.height"
                    decoding="async"
                />
                <figcaption>{{ picture.caption }}</figcaption>
            </figure>
        </div>
        <section class="guide-info" aria-label="Planning your stay">
            <article>
                <h2>Find the right room</h2>
                <p>Each room page lists its published features, bed setup and maximum occupancy.</p>
                <RouterLink class="text-link" :to="{ name: 'rooms' }"
                    >Compare room types</RouterLink
                >
            </article>
            <article>
                <h2>Review your stay</h2>
                <p>
                    Your confirmation contains the stay dates, payment details and cancellation
                    terms.
                </p>
                <RouterLink class="text-link" :to="{ name: 'my-reservations' }"
                    >My reservations</RouterLink
                >
            </article>
            <article>
                <h2>Explore Saigon</h2>
                <p>
                    Plan a morning at Bến Thành Market, a walk through the city centre or a stop at
                    a local coffee shop.
                </p>
                <RouterLink class="text-link" :to="{ name: 'home', hash: '#plan-stay' }"
                    >Find your stay</RouterLink
                >
            </article>
        </section>
    </main>
</template>

<style scoped>
.hotel-guide {
    padding-block: clamp(2rem, 5vw, 4rem);
}
.hotel-guide h1 {
    font-size: clamp(2.5rem, 5vw, 4.25rem);
    line-height: 1.1;
    margin-bottom: 0.65rem;
}
.guide-gallery,
.guide-info {
    display: grid;
    gap: 1rem;
    margin-top: 1.75rem;
}
.guide-gallery {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
.guide-gallery img {
    width: 100%;
    aspect-ratio: 4 / 3;
    object-fit: cover;
}
.guide-gallery figcaption {
    margin-top: 0.5rem;
}
.guide-info {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
}
.guide-info article {
    padding: 1rem;
    border-top: 1px solid var(--line);
}
.guide-info h2 {
    font-size: 1.5rem;
    margin-bottom: 0.5rem;
}
.guide-info a {
    display: inline-block;
    margin-top: 0.75rem;
}
@media (max-width: 640px) {
    .guide-gallery {
        grid-template-columns: minmax(0, 1fr);
    }
}
</style>
