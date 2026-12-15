import { roomTypeIdFromQuery } from './stay.ts';

export const roomComparisonLimit = 3;

export function compareRoomIds(value: unknown): number[] {
    if (typeof value !== 'string') return [];
    const ids = value
        .split(',')
        .map(roomTypeIdFromQuery)
        .filter((id) => id !== null);
    return [...new Set(ids)].slice(0, roomComparisonLimit);
}

export function publishedRoomFacts(description: string) {
    const details = /^(\d+\s*m²)\s*·\s*([^·]+)\s*·\s*([^.!?\n]*)/u.exec(description);
    return {
        size: details?.[1],
        beds: details?.[2]?.trim(),
        outlook: details?.[3]?.trim(),
    };
}
