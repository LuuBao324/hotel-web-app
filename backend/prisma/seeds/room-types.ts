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
        description:
            '24 m² · Queen bed · City view. A writing desk, walk-in shower and blackout curtains make this a practical base for two.',
        pricePerNight: 1000000,
        maxGuests: 2,
        isPublished: true,
    },
    {
        slug: 'deluxe-room',
        name: 'Deluxe Room',
        description:
            '34 m² · King bed · Courtyard view. A window seat and a reading lamp overlook the garden. A daybed accommodates a third guest.',
        pricePerNight: 1500000,
        maxGuests: 3,
        isPublished: true,
    },
    {
        slug: 'suite',
        name: 'Suite',
        description:
            '56 m² · King bed and sofa bed · Garden view. Separate sleeping and sitting rooms give families space to spread out.',
        pricePerNight: 2500000,
        maxGuests: 4,
        isPublished: true,
    },
    {
        slug: 'courtyard-twin',
        name: 'Courtyard Twin',
        description:
            '29 m² · Two single beds · Courtyard view. Each bed has its own reading light. A shared desk faces the courtyard.',
        pricePerNight: 1250000,
        maxGuests: 2,
        isPublished: true,
    },
    {
        slug: 'garden-deluxe',
        name: 'Garden Deluxe',
        description:
            '38 m² · King bed and daybed · Garden terrace. Ground-floor accommodation with a walk-in shower and outdoor seating.',
        pricePerNight: 1850000,
        maxGuests: 3,
        isPublished: true,
    },
    {
        slug: 'family-suite',
        name: 'Family Suite',
        description:
            '70 m² · King bed and two single beds · City view. Two sleeping areas share a living room and dining table.',
        pricePerNight: 3200000,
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

    // Upgrade only the untouched descriptions from the original seed.
    for (const [slug, original] of Object.entries({
        'standard-room': 'A comfortable room with all the essentials.',
        'deluxe-room': 'A spacious room with premium amenities.',
        suite: 'A luxurious suite with a separate living area.',
    })) {
        const room = roomTypes.find((item) => item.slug === slug);
        if (room)
            await prisma.roomType.updateMany({
                where: { slug, description: original },
                data: { description: room.description, version: { increment: 1 } },
            });
    }
    const today = getPropertyDate();
    const dates = getStayDates(today, addCalendarDays(today, 90));
    const allotments = new Map([
        ['standard-room', 10],
        ['deluxe-room', 6],
        ['suite', 2],
        ['courtyard-twin', 4],
        ['garden-deluxe', 2],
        ['family-suite', 1],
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
