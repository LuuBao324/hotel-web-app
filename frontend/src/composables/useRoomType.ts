import { onScopeDispose, ref } from 'vue';
import type { RoomType } from '../types/room';
import { fetchRoomType } from '../services/room-types';

export function useRoomType() {
    const room = ref<RoomType | null>(null);
    const isLoading = ref(false);
    const isNotFound = ref(false);
    const errorMessage = ref('');
    let activeController: AbortController | undefined;
    let latestRequest = 0;

    async function loadRoom(id: number | null): Promise<void> {
        activeController?.abort();
        const requestId = ++latestRequest;
        room.value = null;
        isNotFound.value = false;
        errorMessage.value = '';
        isLoading.value = false;

        if (id === null) return;

        const controller = new AbortController();
        activeController = controller;
        isLoading.value = true;

        try {
            const result = await fetchRoomType(id, controller.signal);
            if (requestId === latestRequest) {
                room.value = result;
                isNotFound.value = result === null;
            }
        } catch {
            if (requestId === latestRequest && !controller.signal.aborted) {
                errorMessage.value = 'Could not load this room. Please try again.';
            }
        } finally {
            if (requestId === latestRequest) isLoading.value = false;
        }
    }

    onScopeDispose(() => {
        latestRequest += 1;
        activeController?.abort();
    });

    return { room, isLoading, isNotFound, errorMessage, loadRoom };
}
