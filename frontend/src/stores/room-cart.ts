import { defineStore } from 'pinia';
import { ref } from 'vue';
import { readRoomCart, saveRoomCart, type RoomCartDraft } from '../utils/room-selection';

export const useRoomCartStore = defineStore('room-cart', () => {
    const draft = ref(readRoomCart());
    const locked = ref(false);
    const contact = ref<{
        owner: string | undefined;
        name: string;
        email: string;
        phone: string;
    }>();

    function save(value: RoomCartDraft | null) {
        draft.value = value;
        saveRoomCart(value);
    }

    return { draft, locked, contact, save };
});
