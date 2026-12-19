<script setup lang="ts">
import { onMounted, onScopeDispose, ref } from 'vue';
import { hotelServicesApi, type HotelService } from '../../services/hotel-services';
import { formatVnd } from '../../utils/stay';

const controller = new AbortController();
const items = ref<HotelService[]>([]);
const cursor = ref<number | null>(null);
const loading = ref(false);
const error = ref('');
async function load(more = false) {
    if (loading.value) return;
    loading.value = true;
    error.value = '';
    try {
        const page = await hotelServicesApi.listPublic(
            more ? cursor.value : null,
            controller.signal,
        );
        if (controller.signal.aborted) return;
        items.value = more ? [...items.value, ...page.data] : page.data;
        cursor.value = page.nextCursor;
    } catch {
        if (!controller.signal.aborted)
            error.value = 'Could not load hotel services. Please try again.';
    } finally {
        loading.value = false;
    }
}
onMounted(() => void load());
onScopeDispose(() => controller.abort());
</script>

<template>
    <main id="main-content" class="page-width services-page">
        <header class="services-heading">
            <h1>Hotel services</h1>
            <p>Speak with the front desk to arrange services for your stay.</p>
        </header>
        <p v-if="error" role="alert">
            {{ error }}
            <button type="button" class="button button-outline" @click="load()">Retry</button>
        </p>
        <p v-if="loading" role="status">Loading services…</p>
        <p v-if="!loading && !error && !items.length">
            There are no services listed at the moment.
        </p>
        <ul v-if="items.length" class="services-grid">
            <li v-for="item in items" :key="item.id">
                <h2>{{ item.name }}</h2>
                <p>{{ item.description }}</p>
                <p class="service-price">
                    <span v-if="item.priceVnd === 0">Complimentary</span>
                    <template v-else
                        ><strong>{{ formatVnd(item.priceVnd) }} VND</strong>
                        {{ item.unit === 'PER_GUEST' ? 'per guest' : 'per stay' }}</template
                    >
                </p>
                <p v-if="item.advanceNoticeDays">
                    Request at least {{ item.advanceNoticeDays }}
                    {{ item.advanceNoticeDays === 1 ? 'day' : 'days' }} in advance.
                </p>
            </li>
        </ul>
        <button
            v-if="cursor !== null"
            type="button"
            class="button button-outline"
            :disabled="loading"
            @click="load(true)"
        >
            Show more services
        </button>
    </main>
</template>

<style scoped>
.services-page {
    padding-block: clamp(2rem, 6vw, 5rem);
}
.services-heading {
    margin-bottom: 2rem;
}
.services-heading h1 {
    font-size: clamp(2.4rem, 6vw, 4.6rem);
    line-height: 1;
    margin-bottom: 1rem;
}
.services-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    gap: 1rem;
    list-style: none;
    padding: 0;
    margin: 0 0 1.5rem;
}
.services-grid li {
    padding: 1.5rem;
    border: 1px solid #d7ddd4;
    background: #fff;
    display: grid;
    align-content: start;
    gap: 0.65rem;
    overflow-wrap: anywhere;
}
.services-grid h2 {
    font-size: 1.6rem;
}
.service-price {
    margin-top: 0.4rem;
    color: var(--forest);
}
</style>
