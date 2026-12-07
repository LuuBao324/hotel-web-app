import { computed, onScopeDispose, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { staffApi } from '../services/staff-api.ts';
import { createBrowserCoordinator } from '../services/staff-coordination.ts';
import { createStaffSession } from '../services/staff-session.ts';

export const useStaffSession = defineStore('staff-session', () => {
    const client = createStaffSession(staffApi, createBrowserCoordinator());
    const state = shallowRef(client.snapshot());
    const stop = client.subscribe(() => {
        state.value = client.snapshot();
    });
    onScopeDispose(() => {
        stop();
        client.dispose();
    });
    return {
        state,
        authenticated: computed(() => state.value.status === 'authenticated'),
        busy: computed(() => state.value.status === 'checking' || state.value.status === 'initial'),
        ensure: client.ensure,
        login: client.login,
        logout: client.logout,
        profile: client.profile,
        authorized: client.authorized,
    };
});
