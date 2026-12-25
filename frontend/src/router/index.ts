import { createRouter, createWebHistory } from 'vue-router';
import { nextTick, ref } from 'vue';
import HomeView from '../views/public/HomeView.vue';
import RoomDetailView from '../views/public/RoomDetailView.vue';
import GuestAccountView from '../views/public/GuestAccountView.vue';
import { pinia } from '../stores';
import { useStaffSession } from '../stores/staff-session';
import { captureVerificationLocation } from '../services/guest-verification-link';

export const router = createRouter({
    history: createWebHistory(),
    async scrollBehavior(to, from, savedPosition) {
        if (savedPosition) return savedPosition;
        if (to.name === 'rooms' && from.name === 'rooms' && to.hash === from.hash) return false;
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
            path: '/staff/service-worklist',
            name: 'staff-service-worklist',
            component: () => import('../views/admin/StaffServiceWorklistView.vue'),
            meta: { staffArea: true, requiresStaff: true },
        },
        {
            path: '/staff/hotel-services',
            name: 'staff-hotel-services',
            component: () => import('../views/admin/StaffHotelServicesView.vue'),
            meta: { staffArea: true, requiresStaff: true, requiresAdmin: true },
        },
        {
            path: '/staff/employees',
            name: 'staff-employees',
            component: () => import('../views/admin/StaffEmployeesView.vue'),
            meta: { staffArea: true, requiresStaff: true, requiresAdmin: true },
        },
        {
            path: '/staff/room-timeline',
            name: 'staff-room-timeline',
            component: () => import('../views/admin/StaffRoomTimelineView.vue'),
            meta: { staffArea: true, requiresStaff: true },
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
            path: '/staff/reports/room-nights',
            name: 'staff-room-night-report',
            component: () => import('../views/admin/StaffRoomNightReportView.vue'),
            meta: { staffArea: true, requiresStaff: true },
        },
        {
            path: '/staff/reports/payments',
            name: 'staff-payment-report',
            component: () => import('../views/admin/StaffRoomNightReportView.vue'),
            props: { payments: true },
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
        { path: '/cart', name: 'room-cart', component: GuestAccountView },
        {
            path: '/cart/add-room',
            name: 'add-room',
            component: () => import('../views/public/AddRoomView.vue'),
        },
        {
            path: '/stay',
            name: 'stay-search',
            component: () => import('../views/public/StaySearchView.vue'),
        },
        { path: '/account/sign-in', name: 'guest-sign-in', component: GuestAccountView },
        {
            path: '/account/profile',
            name: 'guest-profile',
            component: () => import('../views/public/GuestProfileView.vue'),
        },
        { path: '/my-reservations', name: 'my-reservations', component: GuestAccountView },
        { path: '/my-reservations/:id', name: 'owned-reservation', component: GuestAccountView },
        {
            path: '/',
            name: 'home',
            component: HomeView,
        },
        {
            path: '/rooms',
            name: 'rooms',
            component: () => import('../views/public/RoomsView.vue'),
        },
        {
            path: '/rooms/compare',
            name: 'compare-rooms',
            component: () => import('../views/public/RoomCompareView.vue'),
        },
        {
            path: '/services',
            name: 'hotel-services',
            component: () => import('../views/public/HotelServicesView.vue'),
        },
        {
            path: '/hotel-guide',
            name: 'hotel-guide',
            component: () => import('../views/public/HotelGuideView.vue'),
        },
        {
            path: '/rooms/:id',
            name: 'room-detail',
            component: RoomDetailView,
        },
    ],
});

export const navigating = ref(false);
let targetPath: string | undefined;

function finishNavigation(path: string) {
    if (path === targetPath) navigating.value = false;
}
router.afterEach((to) => finishNavigation(to.fullPath));
router.onError((_error, to) => finishNavigation(to.fullPath));

router.beforeEach(async (to) => {
    targetPath = to.fullPath;
    navigating.value = true;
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
    if (!to.meta.staffArea) return true;
    const session = useStaffSession(pinia);
    const authenticated = await session.ensure();
    if (to.meta.requiresStaff && !authenticated) return { name: 'staff-login' };
    if (to.meta.requiresAdmin && session.state.staff?.role !== 'ADMIN')
        return { name: 'staff-home' };
    if (to.name === 'staff-login' && authenticated) return { name: 'staff-home' };
    return true;
});
