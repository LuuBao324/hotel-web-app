import './services/guest-verification-link';
import './services/booking-email';
import { createApp } from 'vue';
import { pinia } from './stores';
import App from './App.vue';
import { router } from './router';
import './assets/styles/main.css';

createApp(App).use(pinia).use(router).mount('#app');
