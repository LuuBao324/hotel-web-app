import { createRouter, createWebHistory } from 'vue-router';
import { nextTick } from 'vue';
import HomeView from '../views/public/HomeView.vue';
import RoomDetailView from '../views/public/RoomDetailView.vue';
import GuestAccountView from '../views/public/GuestAccountView.vue';
import { pinia } from '../stores';
import { useStaffSession } from '../stores/staff-session';
import {
    captureVerificationLocation,
    hasVerificationLink,
} from '../services/guest-verification-link';
import { captureBookingViewLocation, hasViewToken } from '../services/booking-email';

export const router = createRouter({
    history: createWebHistory(),
    async scrollBehavior(to, _from, savedPosition) {
        if (savedPosition) return savedPosition;
        await nextTick();
        if (
            to.name === 'owned-reservation' ||
            to.name === 'manage-booking' ||
            to.name === 'payment-result'
        )
            return { top: 0 };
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
            path: '/booking-access',
            name: 'booking-email',
            component: () => import('../views/public/BookingEmailView.vue'),
        },
        {
            path: '/payment-result',
            name: 'payment-result',
            component: () => import('../views/public/PaymentResultView.vue'),
        },
        {
            path: '/staff/physical-rooms',
            name: 'staff-physical-rooms',
            component: () => import('../views/admin/StaffPhysicalRoomsView.vue'),
            meta: { staffArea: true, requiresStaff: true },
        },
        {
            path: '/staff/conversations',
            name: 'staff-conversations',
            component: () => import('../views/admin/StaffChatView.vue'),
            meta: { staffArea: true, requiresStaff: true },
        },
        {
            path: '/manage-booking',
            name: 'manage-booking',
            component: () => import('../views/public/ManageBookingView.vue'),
        },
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
        { path: '/reserve/:id', name: 'booking', component: GuestAccountView },
        { path: '/my-reservations', name: 'my-reservations', component: GuestAccountView },
        { path: '/my-reservations/:id', name: 'owned-reservation', component: GuestAccountView },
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

router.beforeEach(async (to, from) => {
    if (to.name === 'booking-email') {
        if (to.hash && to.hash !== '#main-content') {
            captureBookingViewLocation({ pathname: to.path, hash: to.hash }, window.history);
            return {
                name: hasViewToken() ? 'booking-email' : 'my-reservations',
                replace: true,
            };
        }
        if (!hasViewToken() && from.name !== 'booking-email')
            return { name: 'my-reservations', replace: true };
    }
    if (
        to.name === 'manage-booking' &&
        ((to.hash && to.hash !== '#main-content') || to.fullPath.includes('?'))
    ) {
        captureVerificationLocation(
            {
                pathname: to.path,
                hash: to.hash,
                search: to.fullPath.includes('?') ? '?invalid' : '',
            },
            window.history,
        );
        return { name: 'manage-booking', replace: true };
    }
    if (to.name === 'manage-booking' && !hasVerificationLink() && from.name !== 'manage-booking')
        return { name: 'my-reservations', replace: true };
    if (!to.meta.staffArea) return true;
    const session = useStaffSession(pinia);
    const authenticated = await session.ensure();
    if (to.meta.requiresStaff && !authenticated) return { name: 'staff-login' };
    if (to.meta.requiresAdmin && session.state.staff?.role !== 'ADMIN')
        return { name: 'staff-home' };
    if (to.name === 'staff-login' && authenticated) return { name: 'staff-home' };
    return true;
});
