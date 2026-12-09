import { ref } from 'vue';
import { guestManagementAvailability } from '../services/guest-booking-api';

const status = ref<'loading' | 'enabled' | 'disabled' | 'error'>('loading');
let pending: Promise<void> | null = null;
export function useGuestManagementAvailability() {
    function load(retry = false): Promise<void> {
        if (pending) return pending;
        if (!retry && status.value !== 'loading') return Promise.resolve();
        status.value = 'loading';
        pending = guestManagementAvailability(AbortSignal.timeout(45000))
            .then((enabled) => {
                status.value = enabled ? 'enabled' : 'disabled';
            })
            .catch(() => {
                status.value = 'error';
            })
            .finally(() => {
                pending = null;
            });
        return pending;
    }
    return { status, load };
}
