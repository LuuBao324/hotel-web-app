import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { toCalendarDate } from '../../shared/utils/stay-dates.js';
import type { StaffBookingsQuery } from './staff-bookings.schemas.js';
import { agreementSnapshotSchema, orderNightlyRates } from './booking-agreements.js';

const summaryFields = {
    id: true,
    reference: true,
    status: true,
    checkIn: true,
    checkOut: true,
    guests: true,
    guestName: true,
    roomNameSnapshot: true,
    _count: { select: { rooms: true } },
    totalVnd: true,
    currency: true,
} satisfies Prisma.BookingSelect;
type Summary = Prisma.BookingGetPayload<{ select: typeof summaryFields }>;
function summary(booking: Summary) {
    return {
        id: booking.id,
        reference: booking.reference,
        status: booking.status,
        guests: booking.guests,
        guestName: booking.guestName,
        roomNameSnapshot:
            booking._count.rooms > 1 ? `${booking._count.rooms} rooms` : booking.roomNameSnapshot,
        currency: booking.currency,
        checkIn: booking.checkIn.toISOString().slice(0, 10),
        checkOut: booking.checkOut.toISOString().slice(0, 10),
        totalVnd: booking.totalVnd.toString(),
    };
}
export function createStaffBookingsService(database: PrismaClient) {
    return {
        async roomNightReport(start: string, end: string) {
            const from = toCalendarDate(start);
            const to = toCalendarDate(end);
            // One statement gives the whole period a consistent inventory snapshot and hold cutoff.
            const days = await database.$queryRaw<
                {
                    date: string;
                    reserved: number;
                    held: number;
                    available: number;
                    openTypes: number;
                }[]
            >`
                WITH nights AS (
                    SELECT ${from}::date + offset_day AS stay_date
                    FROM generate_series(0, ${to}::date - ${from}::date - 1) AS offset_day
                ), allocations AS (
                    SELECT n.stay_date, n.room_type_id,
                        count(*) FILTER (WHERE b.status IN ('CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT')) AS reserved,
                        count(*) FILTER (WHERE b.status = 'PENDING_PAYMENT' AND b.hold_expires_at > statement_timestamp()) AS held
                    FROM booking_nights n JOIN bookings b ON b.id = n.booking_id
                    WHERE n.stay_date >= ${from}::date AND n.stay_date < ${to}::date AND n.released_at IS NULL
                    GROUP BY n.stay_date, n.room_type_id
                ), stock AS (
                    SELECT i.stay_date, count(*) AS open_types,
                        sum(greatest(i.allotment - i.blocked - room_maintenance_count(i.room_type_id, i.stay_date)
                            - coalesce(a.reserved, 0) - coalesce(a.held, 0), 0)) AS available
                    FROM room_inventory_days i
                    JOIN room_types r ON r.id = i.room_type_id AND r.is_published
                    JOIN room_daily_rates rate USING (room_type_id, stay_date)
                    LEFT JOIN allocations a ON a.stay_date = i.stay_date AND a.room_type_id = i.room_type_id
                    WHERE i.stay_date >= ${from}::date AND i.stay_date < ${to}::date AND NOT i.stop_sell
                    GROUP BY i.stay_date
                ), booked AS (
                    SELECT stay_date, sum(reserved) AS reserved, sum(held) AS held
                    FROM allocations GROUP BY stay_date
                )
                SELECT to_char(n.stay_date, 'YYYY-MM-DD') AS date,
                    coalesce(b.reserved, 0)::integer AS reserved,
                    coalesce(b.held, 0)::integer AS held,
                    coalesce(s.available, 0)::integer AS available,
                    coalesce(s.open_types, 0)::integer AS "openTypes"
                FROM nights n LEFT JOIN booked b USING (stay_date) LEFT JOIN stock s USING (stay_date)
                ORDER BY n.stay_date
            `;
            return { start, end, days };
        },
        async paymentReport(start: string, end: string) {
            const days = await database.$queryRaw<
                { date: string; collected: string; refunded: string; net: string }[]
            >`
                WITH days AS (
                    SELECT ${start}::date + offset_day AS hotel_date
                    FROM generate_series(0, ${end}::date - ${start}::date - 1) AS offset_day
                ), amounts AS (
                    SELECT (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS hotel_date,
                        sum(amount_vnd) FILTER (WHERE kind = 'COLLECTION') AS collected,
                        sum(amount_vnd) FILTER (WHERE kind = 'REFUND') AS refunded
                    FROM booking_payments
                    WHERE created_at >= (${start}::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
                        AND created_at < (${end}::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
                    GROUP BY 1
                )
                SELECT to_char(d.hotel_date, 'YYYY-MM-DD') AS date,
                    coalesce(a.collected, 0)::text AS collected,
                    coalesce(a.refunded, 0)::text AS refunded,
                    (coalesce(a.collected, 0) - coalesce(a.refunded, 0))::text AS net
                FROM days d LEFT JOIN amounts a USING (hotel_date)
                ORDER BY d.hotel_date
            `;
            return { start, end, currency: 'VND' as const, days };
        },
        async overview(requestedDate?: string) {
            return database.$transaction(
                async (tx) => {
                    const [clock] = await tx.$queryRaw<{ instant: Date; hotelDate: string }[]>`
                    SELECT instant, (instant AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS "hotelDate"
                    FROM (SELECT clock_timestamp() AS instant) AS current_clock`;
                    if (!clock) throw new Error('Database clock unavailable.');
                    const date = requestedDate ?? clock.hotelDate;
                    const day = toCalendarDate(date);
                    const where = {
                        status: { in: ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'] },
                        checkIn: day,
                    } satisfies Prisma.BookingWhereInput;
                    const arrivals = await tx.booking.count({ where });
                    const departures = await tx.booking.count({
                        where: {
                            status: { in: ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'] },
                            checkOut: day,
                        },
                    });
                    const reservedRooms = await tx.bookingNight.count({
                        where: {
                            stayDate: day,
                            releasedAt: null,
                            booking: { status: { in: ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'] } },
                        },
                    });
                    const [inventory] = await tx.$queryRaw<{ availableRooms: number }[]>`
                    SELECT COALESCE(SUM(GREATEST(i.allotment - i.blocked - room_maintenance_count(i.room_type_id, i.stay_date) - COALESCE(n.reserved, 0), 0)), 0)::integer AS "availableRooms"
                    FROM room_inventory_days i
                    JOIN room_types r ON r.id = i.room_type_id AND r.is_published = true
                    JOIN room_daily_rates rates ON rates.room_type_id = i.room_type_id AND rates.stay_date = i.stay_date
                    LEFT JOIN (
                        SELECT n.room_type_id, COUNT(*)::integer AS reserved FROM booking_nights n
                        JOIN bookings b ON b.id = n.booking_id
                        WHERE n.stay_date = ${day}::date AND n.released_at IS NULL
                          AND (b.hold_expires_at IS NULL OR b.hold_expires_at > ${clock.instant})
                        GROUP BY n.room_type_id
                    ) n ON n.room_type_id = i.room_type_id
                    WHERE i.stay_date = ${day}::date AND i.stop_sell = false`;
                    const rows = await tx.booking.findMany({
                        where,
                        select: summaryFields,
                        orderBy: { id: 'asc' },
                        take: 6,
                    });
                    return {
                        date,
                        timeZone: 'Asia/Ho_Chi_Minh',
                        evaluatedAt: clock.instant.toISOString(),
                        counts: {
                            arrivals,
                            departures,
                            reservedRooms,
                            availableRooms: inventory?.availableRooms ?? 0,
                        },
                        arrivals: rows.map(summary),
                        hasMoreArrivals: arrivals > rows.length,
                    };
                },
                { isolationLevel: 'RepeatableRead' },
            );
        },
        async list(query: StaffBookingsQuery) {
            const where: Prisma.BookingWhereInput = {
                checkIn: {
                    gte: toCalendarDate(query.arrivalFrom),
                    lt: toCalendarDate(query.arrivalTo),
                },
                ...(query.status ? { status: query.status } : {}),
                ...(query.reference ? { reference: query.reference } : {}),
                ...(query.needsRoom
                    ? {
                          AND: { status: { in: ['CONFIRMED', 'CHECKED_IN'] } },
                          rooms: { some: { status: 'CONFIRMED', assignedRoomId: null } },
                      }
                    : {}),
            };
            if (query.cursor) {
                const checkIn = toCalendarDate(query.cursor.checkIn);
                where.OR = [{ checkIn: { gt: checkIn } }, { checkIn, id: { gt: query.cursor.id } }];
            }
            const rows = await database.booking.findMany({
                where,
                select: summaryFields,
                orderBy: [{ checkIn: 'asc' }, { id: 'asc' }],
                take: query.limit + 1,
            });
            const data = rows.slice(0, query.limit).map(summary);
            const last = data[data.length - 1];
            return {
                data,
                pagination: {
                    nextCursor:
                        rows.length > query.limit && last ? `${last.checkIn}_${last.id}` : null,
                },
            };
        },
        async detail(id: string) {
            return database.$transaction(
                async (tx) => {
                    const booking = await tx.booking.findUnique({
                        where: { id },
                        select: {
                            ...summaryFields,
                            guestEmail: true,
                            guestPhone: true,
                            roomSubtotalVnd: true,
                            policySnapshot: true,
                            cancellationDeadlineAt: true,
                            createdAt: true,
                            cancelledAt: true,
                            version: true,
                            roomTypeId: true,
                            assignedRoom: { select: { id: true, number: true, floor: true } },
                            rooms: {
                                orderBy: { position: 'asc' },
                                select: {
                                    position: true,
                                    roomNameSnapshot: true,
                                    guestCount: true,
                                    childCount: true,
                                    status: true,
                                    checkedInAt: true,
                                    checkedOutAt: true,
                                    noShowAt: true,
                                    assignedRoom: {
                                        select: { id: true, number: true, floor: true },
                                    },
                                },
                            },
                            checkedInAt: true,
                            checkedOutAt: true,
                            noShowAt: true,
                            agreements: {
                                select: {
                                    version: true,
                                    snapshot: true,
                                    reason: true,
                                    createdAt: true,
                                },
                                orderBy: { version: 'desc' },
                                take: 11,
                            },
                            nights: {
                                select: { stayDate: true, priceVnd: true, releasedAt: true },
                                orderBy: { stayDate: 'asc' },
                            },
                            events: {
                                select: {
                                    eventType: true,
                                    previousStatus: true,
                                    newStatus: true,
                                    reason: true,
                                    createdAt: true,
                                },
                                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                                take: 21,
                            },
                        },
                    });
                    if (!booking)
                        throw new HttpError(
                            404,
                            'BOOKING_NOT_FOUND',
                            'The requested booking does not exist.',
                        );
                    const {
                        nights,
                        events,
                        agreements,
                        roomSubtotalVnd,
                        _count,
                        rooms,
                        ...details
                    } = booking;
                    return {
                        ...details,
                        ...summary(booking),
                        ...(rooms.length > 1 ? { rooms } : {}),
                        ...(rooms.length === 1 && rooms[0].childCount !== null
                            ? { childCount: rooms[0].childCount }
                            : {}),
                        roomSubtotalVnd: roomSubtotalVnd.toString(),
                        agreements: agreements.slice(0, 10).map((agreement) => ({
                            ...agreement,
                            snapshot: agreementSnapshotSchema.parse(agreement.snapshot),
                        })),
                        hasMoreAgreements: agreements.length > 10,
                        nights:
                            _count.rooms > 1
                                ? orderNightlyRates(nights, booking.checkIn, booking.checkOut).map(
                                      (night) => ({
                                          ...night,
                                          priceVnd: Number(night.priceVnd),
                                          releasedAt: booking.cancelledAt,
                                      }),
                                  )
                                : nights
                                      .filter(
                                          (night) =>
                                              night.stayDate >= booking.checkIn &&
                                              night.stayDate < booking.checkOut,
                                      )
                                      .map((night) => ({
                                          date: night.stayDate.toISOString().slice(0, 10),
                                          priceVnd: night.priceVnd,
                                          releasedAt: night.releasedAt,
                                      })),
                        events: events.slice(0, 20),
                        hasMoreEvents: events.length > 20,
                    };
                },
                { isolationLevel: 'RepeatableRead' },
            );
        },
    };
}
