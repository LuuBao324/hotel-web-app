import { onScopeDispose, ref } from 'vue';
import type { AvailabilityResult, StayQuery } from '../types/availability';
import { fetchAvailability } from '../services/availability';

export function useAvailability() {
    const result = ref<AvailabilityResult | null>(null);
    const isSearching = ref(false);
    const searchError = ref('');
    const hasSearched = ref(false);
    let active: AbortController | undefined;
    let request = 0;

    async function search(query: StayQuery, roomCount?: number): Promise<void> {
        active?.abort();
        active = new AbortController();
        const controller = active;
        const current = ++request;
        hasSearched.value = true;
        isSearching.value = true;
        searchError.value = '';
        result.value = null;
        try {
            const response = await fetchAvailability(query, controller.signal, roomCount);
            if (current === request) result.value = response;
        } catch (error: unknown) {
            if (current === request && !controller.signal.aborted) {
                searchError.value =
                    error instanceof Error ? error.message : 'Please try your search again.';
            }
        } finally {
            if (current === request) isSearching.value = false;
        }
    }

    function clear(): void {
        request++;
        active?.abort();
        result.value = null;
        hasSearched.value = false;
        isSearching.value = false;
        searchError.value = '';
    }

    onScopeDispose(clear);
    return { result, isSearching, searchError, hasSearched, search, clear };
}
