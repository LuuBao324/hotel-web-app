<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useStaffSession } from '../../stores/staff-session';
import StaffIcon from '../ui/StaffIcon.vue';

const session = useStaffSession();
const router = useRouter();
const route = useRoute();
type MenuLink = {
    name: string;
    label: string;
    icon: InstanceType<typeof StaffIcon>['$props']['name'];
    admin?: boolean;
};
const groups: { title: string; links: MenuLink[] }[] = [
    {
        title: 'Front desk',
        links: [
            { name: 'staff-home', label: 'Overview', icon: 'overview' },
            { name: 'staff-bookings', label: 'Reservations', icon: 'reservations' },
            { name: 'staff-conversations', label: 'Conversations', icon: 'chat' },
        ],
    },
    {
        title: 'Operations',
        links: [
            { name: 'staff-room-timeline', label: 'Room timeline', icon: 'rates' },
            { name: 'staff-physical-rooms', label: 'Physical rooms', icon: 'rooms' },
            { name: 'staff-service-worklist', label: 'Service requests', icon: 'services' },
        ],
    },
    {
        title: 'Reports',
        links: [
            { name: 'staff-room-night-report', label: 'Room-night report', icon: 'report' },
            { name: 'staff-payment-report', label: 'Payment report', icon: 'report', admin: true },
        ],
    },
    {
        title: 'Administration',
        links: [
            { name: 'staff-room-types', label: 'Room types & rates', icon: 'rates', admin: true },
            { name: 'staff-employees', label: 'Employees', icon: 'employees', admin: true },
            {
                name: 'staff-hotel-services',
                label: 'Service catalogue',
                icon: 'services',
                admin: true,
            },
        ],
    },
];
const menu = computed(() =>
    groups
        .map(({ title, links }) => ({
            title,
            links: links.filter((link) => !link.admin || session.state.staff?.role === 'ADMIN'),
        }))
        .filter((group) => group.links.length > 0),
);
const currentName = computed(() =>
    route.name === 'staff-calendar' ? 'staff-room-types' : route.name,
);
const currentLabel = computed(
    () =>
        menu.value.flatMap((group) => group.links).find((link) => link.name === currentName.value)
            ?.label,
);
const menuOpen = ref(false);
const menuButton = ref<HTMLButtonElement>();
watch(
    () => route.fullPath,
    () => {
        menuOpen.value = false;
    },
);

function closeMenu(event: KeyboardEvent) {
    if (!menuOpen.value) return;
    event.stopPropagation();
    menuOpen.value = false;
    menuButton.value?.focus();
}

async function signOut(): Promise<void> {
    await session.logout();
    await router.replace({ name: 'staff-login' });
}
</script>

<template>
    <div class="staff-shell" :class="{ 'staff-workspace': session.authenticated }">
        <a class="skip-link" href="#main-content">Skip to content</a>
        <header class="staff-header">
            <RouterLink
                class="wordmark"
                :to="{ name: 'home' }"
                aria-label="Serein Saigon guest website"
                >serein<span class="wordmark-dot">.</span
                ><span class="wordmark-location">SAIGON</span></RouterLink
            >
            <span class="staff-area-label">FRONT DESK</span>
            <div class="staff-header-actions">
                <RouterLink :to="{ name: 'home' }" class="text-link">Hotel website</RouterLink>
                <button
                    v-if="session.authenticated"
                    class="button button-dark"
                    :disabled="session.busy"
                    @click="signOut"
                >
                    Sign out
                </button>
            </div>
        </header>
        <nav
            v-if="session.authenticated"
            class="staff-navigation"
            aria-label="Staff navigation"
            @keydown.esc="closeMenu"
        >
            <button
                ref="menuButton"
                class="staff-navigation-toggle"
                type="button"
                aria-controls="staff-navigation-links"
                :aria-expanded="menuOpen"
                @click="menuOpen = !menuOpen"
            >
                <StaffIcon name="overview" />
                <span
                    ><strong>Workspace menu</strong
                    ><small v-if="currentLabel">{{ currentLabel }}</small></span
                >
                <StaffIcon :name="menuOpen ? 'close' : 'more'" />
            </button>
            <div
                id="staff-navigation-links"
                class="staff-navigation-links"
                :class="{ 'is-open': menuOpen }"
            >
                <div v-for="group in menu" :key="group.title" class="staff-navigation-group">
                    <p>{{ group.title }}</p>
                    <RouterLink
                        v-for="link in group.links"
                        :key="link.name"
                        :to="{ name: link.name }"
                        :class="{ 'is-current-section': link.name === currentName }"
                        :aria-current="
                            route.name === 'staff-calendar' && link.name === currentName
                                ? 'location'
                                : undefined
                        "
                        @click="menuOpen = false"
                        ><StaffIcon :name="link.icon" /> {{ link.label }}</RouterLink
                    >
                </div>
            </div>
        </nav>
        <slot />
        <footer class="staff-footer">
            <span>Serein Saigon · Staff workspace</span>
        </footer>
    </div>
</template>

<style scoped>
.staff-navigation {
    display: block;
    padding-block: 0.6rem;
    overflow-y: auto;
}
.staff-navigation-toggle {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    width: 100%;
    min-height: 3rem;
    padding: 0.6rem 0.85rem;
    border: 1px solid var(--line);
    border-radius: 0.5rem;
    background: var(--paper);
    text-align: left;
}
.staff-navigation-toggle span {
    flex: 1;
    display: grid;
    line-height: 1.35;
}
.staff-navigation-toggle small {
    color: var(--muted);
}
.staff-navigation-links {
    display: none;
}
.staff-navigation-links.is-open {
    display: grid;
    margin-top: 0.85rem;
}
.staff-navigation-group {
    min-width: 0;
}
.staff-navigation-group + .staff-navigation-group {
    margin-top: 1rem;
}
.staff-navigation-group p {
    margin: 0 0 0.2rem 0.7rem;
    color: var(--muted);
    font-size: 0.75rem;
    font-weight: 700;
}
.staff-navigation a {
    display: flex;
    align-items: center;
    min-height: 2.75rem;
    gap: 0.55rem;
    white-space: normal;
}
@media (min-width: 960px) {
    .staff-navigation-toggle {
        display: none;
    }
    .staff-navigation-links {
        display: block;
    }
    .staff-navigation-links.is-open {
        display: block;
        margin-top: 0;
    }
}
</style>
