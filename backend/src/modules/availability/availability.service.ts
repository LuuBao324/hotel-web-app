import { prisma } from '../../config/database.js';
import { getStayDates, toCalendarDate } from '../../shared/utils/stay-dates.js';
import {
    activeBookingNights,
    inventoryNightKey,
    inventoryTime,
    maintenanceByNight,
} from '../bookings/booking-inventory.js';
import type { AvailabilityQuery } from './availability.schemas.js';

export async function searchAvailability(query: AvailabilityQuery) {
    const nights = getStayDates(query.checkIn, query.checkOut);
    const dateRange = { gte: toCalendarDate(query.checkIn), lt: toCalendarDate(query.checkOut) };

    // Nested reads use one consistent snapshot; searches do not acquire inventory holds.
    const { rooms, maintenance } = await prisma.$transaction(
        async (transaction) => {
            const active = activeBookingNights(await inventoryTime(transaction));
            const rooms = await transaction.roomType.findMany({
                where: {
                    isPublished: true,
                    ...(query.rooms && query.rooms > 1 ? {} : { maxGuests: { gte: query.guests } }),
                },
                select: {
                    id: true,
                    name: true,
                    description: true,
                    maxGuests: true,
                    inventoryDays: {
                        where: { stayDate: dateRange },
                        orderBy: { stayDate: 'asc' },
                        select: {
                            stayDate: true,
                            allotment: true,
                            blocked: true,
                            stopSell: true,
                            _count: {
                                select: {
                                    // Prisma groups booking nights before joining the selected inventory.
                                    bookingNights: { where: { ...active, stayDate: dateRange } },
                                },
                            },
                        },
                    },
                    dailyRates: {
                        where: { stayDate: dateRange },
                        orderBy: { stayDate: 'asc' },
                    },
                },
            });
            const maintenance = await maintenanceByNight(
                transaction,
                dateRange.gte,
                dateRange.lt,
                rooms.map((room) => room.id),
            );
            return { rooms, maintenance };
        },
        { isolationLevel: 'RepeatableRead' },
    );

    const data = rooms.flatMap((room) => {
        if (room.inventoryDays.length !== nights.length || room.dailyRates.length !== nights.length)
            return [];
        const remaining = room.inventoryDays.map((day) =>
            day.stopSell
                ? 0
                : day.allotment -
                  day.blocked -
                  (maintenance.get(
                      inventoryNightKey({ roomTypeId: room.id, stayDate: day.stayDate }),
                  ) ?? 0) -
                  day._count.bookingNights,
        );
        const availableRooms = Math.min(...remaining);
        if (availableRooms < 1) return [];

        const nightlyRates = room.dailyRates.map((rate) => ({
            date: rate.stayDate.toISOString().slice(0, 10),
            pricePerNight: rate.pricePerNight,
        }));

        return [
            {
                roomType: {
                    id: room.id,
                    name: room.name,
                    description: room.description,
                    maxGuests: room.maxGuests,
                },
                availableRooms,
                nightlyRates,
                roomSubtotal: nightlyRates.reduce((total, rate) => total + rate.pricePerNight, 0),
            },
        ];
    });

    data.sort(
        (left, right) =>
            left.roomSubtotal - right.roomSubtotal || left.roomType.id - right.roomType.id,
    );

    const roomCount = query.rooms ?? 1;
    const largestAvailableRooms = data
        .flatMap((room) =>
            Array<number>(Math.min(room.availableRooms, roomCount)).fill(room.roomType.maxGuests),
        )
        .sort((left, right) => right - left)
        .slice(0, roomCount);
    const hasEnoughCapacity =
        largestAvailableRooms.length === roomCount &&
        largestAvailableRooms.reduce((capacity, guests) => capacity + guests, 0) >= query.guests;

    return {
        data: hasEnoughCapacity ? data : [],
        stay: { ...query, nights: nights.length, currency: 'VND' },
    };
}
