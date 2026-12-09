function imageVariants(
    name: string,
    height = 1024,
): { src: string; srcset: string; height: number } {
    return {
        src: `/images/${name}-960.v1.webp`,
        srcset: [480, 960, 1536]
            .map((width) => `/images/${name}-${width}.v1.webp ${width}w`)
            .join(', '),
        height,
    };
}

export const courtyardImage = imageVariants('serein-courtyard');

export function roomImage(name: string): { src: string; srcset: string; height: number } {
    const title = name.toLowerCase();
    if (title.includes('suite')) return imageVariants('serein-suite', 864);
    if (title.includes('deluxe')) return imageVariants('serein-deluxe', 864);
    return imageVariants('serein-room');
}

export function roomMood(name: string): string {
    const title = name.toLowerCase();
    if (title.includes('suite')) return 'A little more space. A little less hurry.';
    if (title.includes('deluxe')) return 'Soft light, slow mornings, room to linger.';
    return 'Your own quiet corner of the city.';
}
