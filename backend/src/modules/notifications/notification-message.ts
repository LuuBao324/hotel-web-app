import { z } from 'zod';
import type { PrismaClient, NotificationEventType } from '../../generated/prisma/client.js';
import { NotificationFailure } from './notification-errors.js';
import { agreementSnapshotSchema } from '../bookings/booking-agreements.js';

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
    const state = await database.$transaction(
        async (tx) => {
            const booking = await tx.booking.findUnique({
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
            });
            const intent = await tx.outboxEvent.findFirst({
                where: { id: event.id, bookingId: event.bookingId },
                select: { agreement: { select: { snapshot: true } } },
            });
            return { booking, snapshot: intent?.agreement?.snapshot };
        },
        { isolationLevel: 'RepeatableRead' },
    );
    if (!state.booking || !z.email().safeParse(state.booking.guestEmail).success)
        throw new NotificationFailure('MESSAGE_DATA_INVALID');
    const current = state.booking;
    const parsed =
        state.snapshot === undefined ? null : agreementSnapshotSchema.safeParse(state.snapshot);
    if (parsed && !parsed.success) throw new NotificationFailure('MESSAGE_DATA_INVALID');
    const accepted = parsed?.success ? parsed.data : null;
    const booking = accepted
        ? {
              ...current,
              roomNameSnapshot: accepted.roomName,
              checkIn: new Date(`${accepted.checkIn}T00:00:00Z`),
              checkOut: new Date(`${accepted.checkOut}T00:00:00Z`),
              totalVnd: BigInt(accepted.totalVnd),
              policySnapshot: accepted.policy,
              cancellationDeadlineAt: new Date(accepted.cancellationDeadlineAt),
              nights: accepted.nightlyRates.map((night) => ({
                  stayDate: new Date(`${night.date}T00:00:00Z`),
                  priceVnd: night.priceVnd,
              })),
          }
        : {
              ...current,
              nights: current.nights.filter(
                  (night) => night.stayDate >= current.checkIn && night.stayDate < current.checkOut,
              ),
          };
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
