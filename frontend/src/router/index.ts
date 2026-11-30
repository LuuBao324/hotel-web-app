import { createRouter, createWebHistory } from 'vue-router';
import HomeView from '../views/public/HomeView.vue';
import RoomDetailView from '../views/public/RoomDetailView.vue';

export const router = createRouter({
    history: createWebHistory(),
    routes: [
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
