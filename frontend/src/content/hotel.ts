export function roomImage(name: string): string {
    const title = name.toLowerCase();
    if (title.includes('suite')) return '/images/serein-suite.png';
    if (title.includes('deluxe')) return '/images/serein-deluxe.png';
    return '/images/serein-room.png';
}

export function roomMood(name: string): string {
    const title = name.toLowerCase();
    if (title.includes('suite')) return 'A little more space. A little less hurry.';
    if (title.includes('deluxe')) return 'Soft light, slow mornings, room to linger.';
    return 'Your own quiet corner of the city.';
}
