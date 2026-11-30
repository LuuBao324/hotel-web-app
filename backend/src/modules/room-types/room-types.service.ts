import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';

const publicRoomFields = {
    id: true,
    name: true,
    description: true,
    pricePerNight: true,
    maxGuests: true,
} satisfies Prisma.RoomTypeSelect;

export async function getRoomTypes(guests: number = 1) {
    return prisma.roomType.findMany({
        where: {
            isPublished: true,
            maxGuests: { gte: guests },
        },
        orderBy: [{ pricePerNight: 'asc' }, { id: 'asc' }],
        select: publicRoomFields,
    });
}

export async function getRoomType(id: number) {
    return prisma.roomType.findFirst({
        where: { id, isPublished: true },
        select: publicRoomFields,
    });
}
