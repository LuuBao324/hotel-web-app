import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { toCalendarDate } from '../../shared/utils/stay-dates.js';
import type { StaffBookingsQuery } from './staff-bookings.schemas.js';

const summaryFields = {
    id: true,
    reference: true,
    status: true,
    checkIn: true,
    checkOut: true,
    guests: true,
    guestName: true,
    roomNameSnapshot: true,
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
        roomNameSnapshot: booking.roomNameSnapshot,
        currency: booking.currency,
        checkIn: booking.checkIn.toISOString().slice(0, 10),
        checkOut: booking.checkOut.toISOString().slice(0, 10),
        totalVnd: booking.totalVnd.toString(),
    };
}
export function createStaffBookingsService(database: PrismaClient) {
    return {
        async list(query: StaffBookingsQuery) {
            const where: Prisma.BookingWhereInput = {
                checkIn: {
                    gte: toCalendarDate(query.arrivalFrom),
                    lt: toCalendarDate(query.arrivalTo),
                },
                ...(query.status ? { status: query.status } : {}),
                ...(query.reference ? { reference: query.reference } : {}),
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
                    const { nights, events, roomSubtotalVnd, ...details } = booking;
                    return {
                        ...details,
                        ...summary(booking),
                        roomSubtotalVnd: roomSubtotalVnd.toString(),
                        nights: nights.map((night) => ({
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
