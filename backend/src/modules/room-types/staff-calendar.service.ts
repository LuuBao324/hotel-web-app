import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { getPropertyDate, getStayDates, toCalendarDate } from '../../shared/utils/stay-dates.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import {
    activeBookingNights,
    inventoryNightKey,
    inventoryTime,
    maintenanceByNight,
} from '../bookings/booking-inventory.js';
import type { CalendarRange, CalendarUpdate } from './staff-calendar.schemas.js';

async function readCalendar(tx: Prisma.TransactionClient, id: number, range: CalendarRange) {
    const room = await tx.roomType.findUnique({
        where: { id },
        select: { id: true, name: true, version: true },
    });
    if (!room)
        throw new HttpError(404, 'ROOM_NOT_FOUND', 'The requested room type does not exist.');
    const where = {
        roomTypeId: id,
        stayDate: { gte: toCalendarDate(range.start), lt: toCalendarDate(range.end) },
    };
    const inventory = await tx.roomInventoryDay.findMany({ where });
    const rates = await tx.roomDailyRate.findMany({ where });
    const maintenance = await tx.$queryRaw<{ date: string; blocked: number }[]>`
        SELECT (${where.stayDate.gte}::date + day_offset)::text AS date,
            room_maintenance_count(${id}::integer, ${where.stayDate.gte}::date + day_offset) AS blocked
        FROM generate_series(0, ${where.stayDate.lt}::date - ${where.stayDate.gte}::date - 1) AS day_offset
    `;
    const maintenanceCounts = new Map(maintenance.map((day) => [day.date, day.blocked]));
    const allocations = await tx.bookingNight.groupBy({
        by: ['stayDate'],
        where: { ...where, ...activeBookingNights(await inventoryTime(tx)) },
        _count: { _all: true },
    });
    return {
        room,
        ...range,
        days: getStayDates(range.start, range.end).map((date) => {
            const time = toCalendarDate(date).getTime();
            const day = inventory.find((row) => row.stayDate.getTime() === time);
            const rate = rates.find((row) => row.stayDate.getTime() === time);
            const booked =
                allocations.find((row) => row.stayDate.getTime() === time)?._count._all ?? 0;
            const maintenanceBlocked = maintenanceCounts.get(date) ?? 0;
            return {
                date,
                maintenanceBlocked,
                allotment: day?.allotment ?? null,
                blocked: day?.blocked ?? null,
                stopSell: day?.stopSell ?? null,
                pricePerNight: rate?.pricePerNight ?? null,
                booked,
                available:
                    day && rate
                        ? day.stopSell
                            ? 0
                            : Math.max(0, day.allotment - day.blocked - maintenanceBlocked - booked)
                        : 0,
            };
        }),
    };
}

export function createStaffCalendarService(database: PrismaClient) {
    return {
        read(id: number, range: CalendarRange) {
            // One snapshot prevents a mixed version/rate/inventory response during an admin save.
            return database.$transaction((tx) => readCalendar(tx, id, range), {
                isolationLevel: 'RepeatableRead',
            });
        },
        update(id: number, input: CalendarUpdate, staffId: string) {
            return database.$transaction(
                async (tx) => {
                    await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
                    await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR SHARE`;
                    const staff = await tx.staffUser.findUnique({
                        where: { id: staffId },
                        select: { isActive: true, role: true },
                    });
                    assertStaffPermissions(staff, ['ADMIN']);
                    // Also protects missing nightly rows: bookings take FOR SHARE on this parent first.
                    await tx.$queryRaw`SELECT id FROM room_types WHERE id = ${id} FOR UPDATE`;
                    const room = await tx.roomType.findUnique({ where: { id } });
                    if (!room)
                        throw new HttpError(
                            404,
                            'ROOM_NOT_FOUND',
                            'The requested room type does not exist.',
                        );
                    if (room.version !== input.expectedVersion)
                        throw new HttpError(
                            409,
                            'ROOM_TYPE_CHANGED',
                            'This room calendar changed. Reload before saving.',
                        );
                    const clock = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    if (input.start < getPropertyDate(clock[0].now))
                        throw new HttpError(
                            409,
                            'PAST_DATE',
                            'Past hotel nights cannot be edited.',
                        );
                    const start = toCalendarDate(input.start);
                    const end = toCalendarDate(input.end);
                    await tx.$queryRaw`SELECT room_type_id, stay_date FROM room_inventory_days WHERE room_type_id = ${id} AND stay_date >= ${start}::date AND stay_date < ${end}::date ORDER BY room_type_id, stay_date FOR UPDATE`;
                    await tx.$queryRaw`SELECT room_type_id, stay_date FROM room_daily_rates WHERE room_type_id = ${id} AND stay_date >= ${start}::date AND stay_date < ${end}::date ORDER BY room_type_id, stay_date FOR UPDATE`;
                    const allocations = await tx.bookingNight.groupBy({
                        by: ['stayDate'],
                        where: {
                            roomTypeId: id,
                            stayDate: { gte: start, lt: end },
                            ...activeBookingNights(await inventoryTime(tx)),
                        },
                        _count: { _all: true },
                    });
                    const maintenance = await maintenanceByNight(tx, start, end, [id]);
                    if (
                        allocations.some(
                            (day) =>
                                day._count._all +
                                    (maintenance.get(
                                        inventoryNightKey({
                                            roomTypeId: id,
                                            stayDate: day.stayDate,
                                        }),
                                    ) ?? 0) >
                                input.allotment - input.blocked,
                        )
                    )
                        throw new HttpError(
                            409,
                            'INVENTORY_IN_USE',
                            'The selected totals cannot accommodate existing bookings. No days were changed.',
                        );
                    for (const date of getStayDates(input.start, input.end)) {
                        const key = { roomTypeId: id, stayDate: toCalendarDate(date) };
                        const inventory = {
                            allotment: input.allotment,
                            blocked: input.blocked,
                            stopSell: input.stopSell,
                        };
                        await tx.roomInventoryDay.upsert({
                            where: { roomTypeId_stayDate: key },
                            create: { ...key, ...inventory },
                            update: inventory,
                        });
                        await tx.roomDailyRate.upsert({
                            where: { roomTypeId_stayDate: key },
                            create: { ...key, pricePerNight: input.pricePerNight },
                            update: { pricePerNight: input.pricePerNight },
                        });
                    }
                    await tx.roomType.update({
                        where: { id },
                        data: { version: { increment: 1 } },
                    });
                    return readCalendar(tx, id, { start: input.start, end: input.end });
                },
                { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 },
            );
        },
    };
}
