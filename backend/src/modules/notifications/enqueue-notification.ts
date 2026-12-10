import { randomUUID } from 'node:crypto';
import type {
    Prisma,
    NotificationEventType,
    NotificationChannel,
} from '../../generated/prisma/client.js';

export async function enqueueBookingNotification(
    tx: Prisma.TransactionClient,
    bookingId: string,
    eventType: NotificationEventType,
    channel: NotificationChannel = 'LOCAL',
): Promise<void> {
    // Explicit database time avoids Prisma's application-clock defaults when claiming due work.
    await tx.$executeRaw`
        INSERT INTO outbox_events (id, booking_id, event_type, delivery_channel, created_at, available_at, agreement_id)
        VALUES (${randomUUID()}::uuid, ${bookingId}::uuid, ${eventType}::notification_event_type, ${channel}::notification_channel,
            clock_timestamp(), clock_timestamp(),
            (SELECT id FROM booking_agreements WHERE booking_id = ${bookingId}::uuid ORDER BY version DESC LIMIT 1))`;
}
