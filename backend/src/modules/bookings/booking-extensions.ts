import type { Booking, Prisma } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { getStayDates, toCalendarDate } from '../../shared/utils/stay-dates.js';
import { activeMaintenance } from '../physical-rooms/room-maintenance.js';
import { agreementSnapshotSchema, orderNightlyRates } from './booking-agreements.js';
import { activeBookingNights, inventoryNightKey, maintenanceByNight } from './booking-inventory.js';

function conflict(code: string, message: string): never {
    throw new HttpError(409, code, message);
}

export async function evaluateStayExtension(
    tx: Prisma.TransactionClient,
    booking: Booking,
    dates: { checkIn: string; checkOut: string },
) {
    const currentArrival = booking.checkIn.toISOString().slice(0, 10);
    const currentDeparture = booking.checkOut.toISOString().slice(0, 10);
    const [clock] = await tx.$queryRaw<{ now: Date; today: string }[]>`
        SELECT instant AS now, (instant AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS today
        FROM (SELECT clock_timestamp() AS instant) c
    `;
    if (!clock) throw new Error('Database clock unavailable.');
    if (
        dates.checkIn !== currentArrival ||
        dates.checkOut <= currentDeparture ||
        currentDeparture < clock.today
    )
        conflict(
            'INVALID_EXTENSION_DATES',
            'Keep the current arrival and choose a later departure before the stay becomes overdue.',
        );

    const units = await tx.bookingRoom.findMany({
        where: { bookingId: booking.id },
        orderBy: { position: 'asc' },
        include: { assignedRoom: { select: { id: true, isActive: true, roomTypeId: true } } },
    });
    const assigned = units.flatMap((unit) =>
        unit.status === 'CHECKED_IN' &&
        unit.assignedRoom?.isActive &&
        unit.assignedRoom.roomTypeId === unit.roomTypeId
            ? [{ ...unit, physicalRoomId: unit.assignedRoom.id }]
            : [],
    );
    if (
        !assigned.length ||
        assigned.length !== units.length ||
        new Set(assigned.map((unit) => unit.physicalRoomId)).size !== units.length
    )
        conflict(
            'EXTENSION_ROOMS_NOT_IN_HOUSE',
            'Every room in the reservation must be checked in with a current room assignment.',
        );

    const roomIds = assigned.map((unit) => unit.physicalRoomId);
    const start = booking.checkOut;
    const end = toCalendarDate(dates.checkOut);
    const range = { gte: start, lt: end };
    const occupied = await tx.bookingRoomNight.findFirst({
        where: { physicalRoomId: { in: roomIds }, stayDate: range, releasedAt: null },
        orderBy: { stayDate: 'asc' },
    });
    if (occupied)
        conflict(
            'PHYSICAL_ROOM_UNAVAILABLE',
            `An assigned room is already booked on ${occupied.stayDate.toISOString().slice(0, 10)}.`,
        );
    const block = await tx.roomMaintenanceBlock.findFirst({
        where: { physicalRoomId: { in: roomIds }, ...activeMaintenance(start, end) },
    });
    if (block)
        conflict(
            'ROOM_UNDER_MAINTENANCE',
            'An assigned room has scheduled maintenance during the extension.',
        );

    const requiredByType = new Map<number, number>();
    for (const unit of assigned)
        requiredByType.set(unit.roomTypeId, (requiredByType.get(unit.roomTypeId) ?? 0) + 1);
    const typeIds = [...requiredByType.keys()];
    const inventory = await tx.roomInventoryDay.findMany({
        where: { roomTypeId: { in: typeIds }, stayDate: range },
    });
    const rates = await tx.roomDailyRate.findMany({
        where: { roomTypeId: { in: typeIds }, stayDate: range },
    });
    const used = await tx.bookingNight.groupBy({
        by: ['roomTypeId', 'stayDate'],
        where: { roomTypeId: { in: typeIds }, stayDate: range, ...activeBookingNights(clock.now) },
        _count: { _all: true },
    });
    const maintenance = await maintenanceByNight(tx, start, end, typeIds);
    const stockByNight = new Map(inventory.map((day) => [inventoryNightKey(day), day]));
    const priceByNight = new Map(
        rates.map((rate) => [inventoryNightKey(rate), rate.pricePerNight]),
    );
    const usedByNight = new Map(used.map((night) => [inventoryNightKey(night), night._count._all]));
    const extraDates = getStayDates(currentDeparture, dates.checkOut).map(toCalendarDate);

    for (const stayDate of extraDates) {
        for (const [roomTypeId, needed] of requiredByType) {
            const key = inventoryNightKey({ roomTypeId, stayDate });
            const stock = stockByNight.get(key);
            if (
                !stock ||
                stock.stopSell ||
                !priceByNight.has(key) ||
                stock.allotment -
                    stock.blocked -
                    (maintenance.get(key) ?? 0) -
                    (usedByNight.get(key) ?? 0) <
                    needed
            )
                conflict(
                    'ROOM_UNAVAILABLE',
                    `Not enough rooms or no rate is available on ${stayDate.toISOString().slice(0, 10)}.`,
                );
        }
    }

    const previousNights = await tx.bookingNight.findMany({
        where: {
            bookingId: booking.id,
            stayDate: { gte: booking.checkIn, lt: start },
            releasedAt: null,
        },
    });
    const oldDuration = getStayDates(currentArrival, currentDeparture).length;
    if (
        assigned.some(
            (unit) =>
                previousNights.filter((night) => night.roomPosition === unit.position).length !==
                oldDuration,
        ) ||
        previousNights.reduce((sum, night) => sum + BigInt(night.priceVnd), 0n) !==
            booking.roomSubtotalVnd
    )
        conflict(
            'BOOKING_ALLOCATION_CONFLICT',
            'The current nightly allocation needs review before the stay can be extended.',
        );

    const extraNights = assigned.flatMap(({ position: roomPosition, roomTypeId, physicalRoomId }) =>
        extraDates.map((stayDate) => ({
            roomPosition,
            roomTypeId,
            physicalRoomId,
            stayDate,
            priceVnd:
                priceByNight.get(inventoryNightKey({ roomTypeId, stayDate })) ??
                conflict('ROOM_UNAVAILABLE', 'A rate is missing for the extension.'),
        })),
    );
    const allNights = [...previousNights, ...extraNights];
    const extraVnd = extraNights.reduce((sum, night) => sum + BigInt(night.priceVnd), 0n);
    const snapshot = agreementSnapshotSchema.parse({
        roomTypeId: booking.roomTypeId,
        ...dates,
        guests: booking.guests,
        roomName: units.length > 1 ? `${units.length} rooms` : booking.roomNameSnapshot,
        nightlyRates: orderNightlyRates(allNights, booking.checkIn, end),
        ...(units.length > 1
            ? {
                  rooms: units.map((unit) => ({
                      position: unit.position,
                      roomTypeId: unit.roomTypeId,
                      roomName: unit.roomNameSnapshot,
                      ...(unit.guestCount === null ? {} : { guests: unit.guestCount }),
                      nightlyRates: orderNightlyRates(
                          allNights.filter((night) => night.roomPosition === unit.position),
                          booking.checkIn,
                          end,
                      ),
                  })),
              }
            : {}),
        totalVnd: (booking.totalVnd + extraVnd).toString(),
        currency: booking.currency,
        policy: booking.policySnapshot,
        cancellationDeadlineAt: booking.cancellationDeadlineAt.toISOString(),
    });
    return { snapshot, extraNights, evaluatedAt: clock.now.toISOString() };
}
