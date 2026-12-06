import { createRouter, createWebHistory } from 'vue-router';
import { nextTick } from 'vue';
import HomeView from '../views/public/HomeView.vue';
import RoomDetailView from '../views/public/RoomDetailView.vue';
import BookingView from '../views/public/BookingView.vue';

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
