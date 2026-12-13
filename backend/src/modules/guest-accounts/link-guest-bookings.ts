import type { Prisma } from '../../generated/prisma/client.js';
import type { BookingStatus } from '../../generated/prisma/enums.js';

// Only call after verifying an authoritative Google email.
export async function linkGuestBookings(
    tx: Prisma.TransactionClient,
    guestId: string,
    verifiedEmail: string,
) {
    const linked = await tx.$queryRaw<{ id: string; status: BookingStatus }[]>`
        UPDATE bookings SET owner_id = ${guestId}::uuid
        WHERE owner_id IS NULL AND lower(guest_email) = ${verifiedEmail.toLowerCase()}
        RETURNING id, status`;
    if (linked.length)
        await tx.bookingEvent.createMany({
            data: linked.map(({ id, status }) => ({
                bookingId: id,
                eventType: 'OWNER_LINKED',
                previousStatus: status,
                newStatus: status,
                reason: 'Linked after verification with Google.',
            })),
        });
}
