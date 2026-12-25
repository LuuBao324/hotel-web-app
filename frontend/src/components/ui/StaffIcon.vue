<script setup lang="ts">
const paths = {
    report: 'M4 4v16h16 M8 16v-4 M12 16V8 M16 16V5',
    download: 'M12 3v12 m-4-4 4 4 4-4 M5 17v4h14v-4',
    overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    reservations: 'M7 3v4 M17 3v4 M4 5h16v16H4z M4 10h16 M8 14h4 M8 17h7',
    rooms: 'M3 18v-7m18 7v-7 M3 15h18 M5 15V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7 M5 11h14 M12 8v3',
    rates: 'M4 7h16 M4 17h16 M8 4v6 M16 14v6',
    chat: 'M4 4h16v12H9l-5 4z M8 9h8 M8 12h5',
    add: 'M12 5v14 M5 12h14',
    services: 'M4 18h16 M5 15a7 7 0 0 1 14 0 M12 8V6 M3 15h18',
    employees:
        'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M20 21v-2a4 4 0 0 0-2-3.5 M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 3.2a4 4 0 0 1 0 7.6',
    search: 'M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z M15 15l5 5',
    next: 'm9 6 6 6-6 6',
    more: 'm6 9 6 6 6-6',
    close: 'm6 6 12 12 M18 6 6 18',
    edit: 'M4 20h4L20 8l-4-4L4 16z M14 6l4 4',
    check: 'm5 12 4 4L19 6',
    retry: 'M3 10a9 9 0 1 1 2 8 M3 4v6h6',
} as const;

defineProps<{ name: keyof typeof paths }>();
</script>

<template>
    <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        stroke-width="1.65"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        focusable="false"
        class="staff-icon"
    >
        <path :d="paths[name]" />
    </svg>
</template>

<style scoped>
.staff-icon {
    display: inline-block;
    flex: none;
    vertical-align: middle;
}
</style>
