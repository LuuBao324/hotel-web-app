import { z } from 'zod';
import type { PrismaClient, NotificationEventType } from '../../generated/prisma/client.js';
import { NotificationFailure } from './notification-errors.js';

export interface NotificationMessage {
    outboxId: string;
    bookingId: string;
    eventType: NotificationEventType;
    to: string;
    subject: string;
    text: string;
}

export async function loadNotificationMessage(
    database: PrismaClient,
    event: { id: string; bookingId: string; eventType: NotificationEventType },
): Promise<NotificationMessage> {
    const booking = await database.$transaction(
        (tx) =>
            tx.booking.findUnique({
                where: { id: event.bookingId },
                select: {
                    reference: true,
                    status: true,
                    guestName: true,
                    guestEmail: true,
                    roomNameSnapshot: true,
                    checkIn: true,
                    checkOut: true,
                    totalVnd: true,
                    currency: true,
                    policySnapshot: true,
                    cancellationDeadlineAt: true,
                    cancelledAt: true,
                    nights: {
                        select: { stayDate: true, priceVnd: true },
                        orderBy: { stayDate: 'asc' },
                    },
                },
            }),
        { isolationLevel: 'RepeatableRead' },
    );
    if (!booking || !z.email().safeParse(booking.guestEmail).success)
        throw new NotificationFailure('MESSAGE_DATA_INVALID');
    const policy = z
        .object({ version: z.string().min(1), terms: z.string().min(1) })
        .safeParse(booking.policySnapshot);
    if (
        !policy.success ||
        (event.eventType === 'BOOKING_CANCELLED' &&
            (booking.status !== 'CANCELLED' || !booking.cancelledAt))
    )
        throw new NotificationFailure('MESSAGE_DATA_INVALID');
    const confirmed = event.eventType === 'BOOKING_CONFIRMED';
    const date = (value: Date) => value.toISOString().slice(0, 10);
    // Render the immutable agreement for the event, not the booking's latest status or current rates.
    const text = [
        `Hello ${booking.guestName},`,
        '',
        confirmed
            ? `Your booking ${booking.reference} was confirmed.`
            : `Your booking ${booking.reference} was cancelled.`,
        `Room: ${booking.roomNameSnapshot}`,
        `Stay: ${date(booking.checkIn)} to ${date(booking.checkOut)} (departure excluded)`,
        ...booking.nights.map(
            (night) => `${date(night.stayDate)}: ${night.priceVnd} ${booking.currency}`,
        ),
        `Accepted total: ${booking.totalVnd.toString()} ${booking.currency}`,
        confirmed
            ? 'Payment is due at the hotel.'
            : `Cancelled at: ${booking.cancelledAt?.toISOString()}. No online refund was issued.`,
        `Accepted cancellation policy (${policy.data.version}): ${policy.data.terms}`,
        `Cancellation deadline: ${booking.cancellationDeadlineAt.toISOString()}`,
        '',
        'This reference alone does not authorize access to or cancellation of a booking.',
        'Serein Saigon — fictional hotel portfolio project.',
    ].join('\n');
    return {
        outboxId: event.id,
        bookingId: event.bookingId,
        eventType: event.eventType,
        to: booking.guestEmail,
        subject: `${confirmed ? 'Booking confirmed' : 'Booking cancelled'} · ${booking.reference}`,
        text,
    };
}
