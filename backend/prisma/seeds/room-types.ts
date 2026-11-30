import { prisma } from '../../src/config/database.js';
import {
    addCalendarDays,
    getPropertyDate,
    getStayDates,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';

const roomTypes = [
    {
        slug: 'standard-room',
        name: 'Standard Room',
        description: 'A comfortable room with all the essentials.',
        pricePerNight: 1000000,
        maxGuests: 2,
        isPublished: true,
    },
    {
        slug: 'deluxe-room',
        name: 'Deluxe Room',
        description: 'A spacious room with premium amenities.',
        pricePerNight: 1500000,
        maxGuests: 3,
        isPublished: true,
    },
    {
        slug: 'suite',
        name: 'Suite',
        description: 'A luxurious suite with a separate living area.',
        pricePerNight: 2500000,
        maxGuests: 4,
        isPublished: true,
    },
];

try {
    await prisma.$transaction(
        roomTypes.map((room) =>
            prisma.roomType.upsert({
                where: { slug: room.slug },
                create: room,
                update: {},
            }),
        ),
    );

    const today = getPropertyDate();
    const dates = getStayDates(today, addCalendarDays(today, 90));
    const allotments = new Map([
        ['standard-room', 10],
        ['deluxe-room', 6],
        ['suite', 2],
    ]);

    for (const seedRoom of roomTypes) {
        const room = await prisma.roomType.findUniqueOrThrow({ where: { slug: seedRoom.slug } });
        const allotment = allotments.get(seedRoom.slug);
        if (allotment === undefined)
            throw new Error('Missing development inventory configuration.');
        await prisma.$transaction([
            prisma.roomInventoryDay.createMany({
                data: dates.map((date) => ({
                    roomTypeId: room.id,
                    stayDate: toCalendarDate(date),
                    allotment,
                })),
                skipDuplicates: true,
            }),
            prisma.roomDailyRate.createMany({
                data: dates.map((date) => {
                    const weekday = toCalendarDate(date).getUTCDay();
                    return {
                        roomTypeId: room.id,
                        stayDate: toCalendarDate(date),
                        pricePerNight: room.pricePerNight + ([5, 6].includes(weekday) ? 200000 : 0),
                    };
                }),
                skipDuplicates: true,
            }),
        ]);
    }

    console.log(
        'Development room types, 90 days of inventory, and nightly rates are ready. Existing records were preserved.',
    );
} finally {
    await prisma.$disconnect();
}
