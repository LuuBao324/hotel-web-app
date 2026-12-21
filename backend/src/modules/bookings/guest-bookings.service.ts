import { orderNightlyRates } from './booking-agreements.js';
import type { PrismaClient, NotificationChannel } from '../../generated/prisma/client.js';
import { authorizeBookingManagement } from './booking-access.service.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { createBookingCancellationService } from './booking-cancellation.service.js';

export function createGuestBookingsService(
    database: PrismaClient,
    notificationChannel: NotificationChannel = 'LOCAL',
) {
    const cancellation = createBookingCancellationService(database, notificationChannel);
    return {
        cancellationPreview(id: string, token: string) {
            return cancellation.preview(id, { kind: 'GUEST', token });
        },
        cancel(id: string, token: string) {
            return cancellation.cancel(id, 'Cancelled by verified guest.', {
                kind: 'GUEST',
                token,
            });
        },
        async detail(id: string, token: unknown) {
            return database.$transaction(
                async (tx) => {
                    // Both authorization and booking data come from this read transaction's snapshot.
                    const bookingId = await authorizeBookingManagement(tx, token, id);
                    const booking = await tx.booking.findUnique({
                        where: { id: bookingId },
                        select: {
                            id: true,
                            reference: true,
                            status: true,
                            checkIn: true,
                            checkOut: true,
                            guests: true,
                            guestName: true,
                            guestEmail: true,
                            guestPhone: true,
                            roomNameSnapshot: true,
                            rooms: {
                                select: { position: true, roomNameSnapshot: true },
                                orderBy: { position: 'asc' },
                            },
                            roomSubtotalVnd: true,
                            totalVnd: true,
                            currency: true,
                            policySnapshot: true,
                            cancellationDeadlineAt: true,
                            createdAt: true,
                            cancelledAt: true,
                            serviceRequests: {
                                select: {
                                    id: true,
                                    serviceName: true,
                                    serviceDate: true,
                                    quantity: true,
                                    unitPriceVnd: true,
                                    status: true,
                                    chargedAt: true,
                                    reversedAt: true,
                                },
                                orderBy: [{ serviceDate: 'asc' }, { id: 'asc' }],
                            },
                            nights: {
                                select: { stayDate: true, priceVnd: true },
                                orderBy: { stayDate: 'asc' },
                            },
                        },
                    });
                    if (!booking)
                        throw new HttpError(
                            401,
                            'BOOKING_ACCESS_DENIED',
                            'Verify your booking access to continue.',
                        );
                    return {
                        id: booking.id,
                        reference: booking.reference,
                        status: booking.status,
                        checkIn: booking.checkIn.toISOString().slice(0, 10),
                        checkOut: booking.checkOut.toISOString().slice(0, 10),
                        guests: booking.guests,
                        guest: {
                            name: booking.guestName,
                            email: booking.guestEmail,
                            phone: booking.guestPhone,
                        },
                        room: {
                            name:
                                booking.rooms.length > 1
                                    ? booking.rooms.map((room) => room.roomNameSnapshot).join(', ')
                                    : booking.roomNameSnapshot,
                        },
                        nightlyRates: orderNightlyRates(
                            booking.nights,
                            booking.checkIn,
                            booking.checkOut,
                        ),
                        services: booking.serviceRequests.map((request) => ({
                            id: request.id,
                            name: request.serviceName,
                            date: request.serviceDate.toISOString().slice(0, 10),
                            quantity: request.quantity,
                            status: request.status,
                            amountVnd: (
                                BigInt(request.unitPriceVnd) * BigInt(request.quantity)
                            ).toString(),
                            chargeStatus: request.reversedAt
                                ? 'REVERSED'
                                : request.chargedAt
                                  ? 'POSTED'
                                  : 'NOT_POSTED',
                        })),
                        roomSubtotalVnd: booking.roomSubtotalVnd.toString(),
                        totalVnd: booking.totalVnd.toString(),
                        currency: booking.currency,
                        policy: booking.policySnapshot,
                        cancellationDeadlineAt: booking.cancellationDeadlineAt,
                        createdAt: booking.createdAt,
                        cancelledAt: booking.cancelledAt,
                    };
                },
                { isolationLevel: 'RepeatableRead' },
            );
        },
    };
}
