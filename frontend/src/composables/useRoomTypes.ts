import { onScopeDispose, ref } from 'vue';
import type { RoomType } from '../types/room.js';
import { fetchRoomTypes } from '../services/room-types.js';

export function useRoomTypes() {
    const rooms = ref<RoomType[]>([]);
    const isLoading = ref(false);
    const errorMessage = ref('');
    let activeController: AbortController | undefined;
    let latestRequest = 0;

    async function loadRooms(guests: number = 1): Promise<void> {
        activeController?.abort();
        const controller = new AbortController();
        activeController = controller;
        const requestId = ++latestRequest;

        isLoading.value = true;
        errorMessage.value = '';
        rooms.value = [];

        try {
            const result = await fetchRoomTypes(guests, controller.signal);
            if (requestId === latestRequest) {
                rooms.value = result;
            }
        } catch (error: unknown) {
            if (requestId === latestRequest && !controller.signal.aborted) {
                errorMessage.value =
                    error instanceof Error ? error.message : 'An unexpected error occurred.';
            }
        } finally {
            if (requestId === latestRequest) {
                isLoading.value = false;
            }
        }
    }

    onScopeDispose(() => {
        latestRequest += 1;
        activeController?.abort();
    });
    return {
        rooms,
        isLoading,
        errorMessage,
        loadRooms,
    };
}
