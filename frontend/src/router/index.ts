import { createRouter, createWebHistory } from 'vue-router';
import { nextTick } from 'vue';
import HomeView from '../views/public/HomeView.vue';
import RoomDetailView from '../views/public/RoomDetailView.vue';
import BookingView from '../views/public/BookingView.vue';
import { pinia } from '../stores';
import { useStaffSession } from '../stores/staff-session';

export const router = createRouter({
    history: createWebHistory(),
    async scrollBehavior(to, _from, savedPosition) {
        if (savedPosition) return savedPosition;
        await nextTick();
        if (to.hash)
            return {
                el: to.hash,
                top: 104,
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'auto'
                    : 'smooth',
            };
        return { top: 0 };
    },
    routes: [
        {
            path: '/staff/bookings',
            name: 'staff-bookings',
            component: () => import('../views/admin/StaffBookingsView.vue'),
            meta: { staffArea: true, requiresStaff: true },
        },
        {
            path: '/staff/room-types/:id/calendar',
            name: 'staff-calendar',
            component: () => import('../views/admin/StaffCalendarView.vue'),
            meta: { staffArea: true, requiresStaff: true, requiresAdmin: true },
        },
        {
            path: '/staff/room-types',
            name: 'staff-room-types',
            component: () => import('../views/admin/StaffRoomTypesView.vue'),
            meta: { staffArea: true, requiresStaff: true, requiresAdmin: true },
        },
        {
            path: '/staff/login',
            name: 'staff-login',
            component: () => import('../views/admin/StaffLoginView.vue'),
            meta: { staffArea: true },
        },
        {
            path: '/staff',
            name: 'staff-home',
            component: () => import('../views/admin/StaffHomeView.vue'),
            meta: { staffArea: true, requiresStaff: true },
        },
        { path: '/reserve/:id', name: 'booking', component: BookingView },
        {
            path: '/',
            name: 'home',
            component: HomeView,
        },
        {
            path: '/rooms/:id',
            name: 'room-detail',
            component: RoomDetailView,
        },
    ],
});

router.beforeEach(async (to) => {
    if (!to.meta.staffArea) return true;
    const session = useStaffSession(pinia);
    const authenticated = await session.ensure();
    if (to.meta.requiresStaff && !authenticated) return { name: 'staff-login' };
    if (to.meta.requiresAdmin && session.state.staff?.role !== 'ADMIN')
        return { name: 'staff-home' };
    if (to.name === 'staff-login' && authenticated) return { name: 'staff-home' };
    return true;
});
