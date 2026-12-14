import {
    Prisma,
    type PrismaClient,
    type NotificationChannel,
} from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { getStayDates } from '../../shared/utils/stay-dates.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import { cancellationDecision } from './booking-cancellation.js';
import { enqueueBookingNotification } from '../notifications/enqueue-notification.js';
import {
    authorizeBookingManagement,
    lockAndAuthorizeBookingManagement,
} from './booking-access.service.js';

type CancellationActor = { kind: 'STAFF'; staffId: string } | { kind: 'GUEST'; token: string };
type CancellationReader = { kind: 'STAFF' } | { kind: 'GUEST'; token: string };

const receiptFields = {
    id: true,
    reference: true,
    status: true,
    cancelledAt: true,
} satisfies Prisma.BookingSelect;
function missing(): never {
    throw new HttpError(404, 'BOOKING_NOT_FOUND', 'The requested booking does not exist.');
}
function allocationConflict(): never {
    throw new HttpError(
        409,
        'BOOKING_ALLOCATION_CONFLICT',
        'This booking has inconsistent nightly allocations and requires review. No changes were made.',
    );
}
export function createBookingCancellationService(
    database: PrismaClient,
    notificationChannel: NotificationChannel = 'LOCAL',
) {
    return {
        preview(id: string, actor: CancellationReader) {
            return database.$transaction(
                async (tx) => {
                    if (actor.kind === 'GUEST')
                        await authorizeBookingManagement(tx, actor.token, id);
                    const booking = await tx.booking.findUnique({
                        where: { id },
                        select: {
                            ...receiptFields,
                            checkIn: true,
                            checkOut: true,
                            cancellationDeadlineAt: true,
                            rooms: { select: { position: true }, orderBy: { position: 'asc' } },
                            nights: {
                                where: { releasedAt: null },
                                select: { stayDate: true, roomPosition: true },
                                orderBy: [{ roomPosition: 'asc' }, { stayDate: 'asc' }],
                            },
                        },
                    });
                    if (!booking) missing();
                    const clock = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    const decision = cancellationDecision(
                        booking.status,
                        booking.cancellationDeadlineAt,
                        clock[0].now,
                    );
                    const dates = getStayDates(
                        booking.checkIn.toISOString().slice(0, 10),
                        booking.checkOut.toISOString().slice(0, 10),
                    );
                    if (
                        decision.canCancel &&
                        (booking.nights.length !== dates.length * booking.rooms.length ||
                            booking.nights.some(
                                (night, index) =>
                                    night.roomPosition !==
                                        booking.rooms[Math.floor(index / dates.length)]?.position ||
                                    night.stayDate.toISOString().slice(0, 10) !==
                                        dates[index % dates.length],
                            ))
                    )
                        allocationConflict();
                    return {
                        bookingId: booking.id,
                        reference: booking.reference,
                        status: booking.status,
                        ...decision,
                        deadlineAt: booking.cancellationDeadlineAt,
                        evaluatedAt: clock[0].now,
                        nightsToRelease: decision.canCancel ? booking.nights.length : 0,
                    };
                },
                { isolationLevel: 'RepeatableRead' },
            );
        },
        async cancel(id: string, reason: string, actor: CancellationActor) {
            try {
                return await database.$transaction(
                    async (tx) => {
                        await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
                        await tx.$executeRaw`SET LOCAL statement_timeout = '8s'`;
                        if (actor.kind === 'STAFF') {
                            await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${actor.staffId}::uuid FOR SHARE`;
                            const staff = await tx.staffUser.findUnique({
                                where: { id: actor.staffId },
                                select: { role: true, isActive: true },
                            });
                            assertStaffPermissions(staff, ['ADMIN', 'RECEPTIONIST']);
                        } else {
                            await authorizeBookingManagement(tx, actor.token, id);
                        }
                        // Only immutable routing data is read before locks. Re-read the booking after locking.
                        const locator = await tx.booking.findUnique({
                            where: { id },
                            select: { rooms: { select: { roomTypeId: true } } },
                        });
                        if (!locator) missing();
                        const typeIds = [...new Set(locator.rooms.map((room) => room.roomTypeId))];
                        if (!typeIds.length) allocationConflict();
                        await tx.$queryRaw`SELECT id FROM room_types WHERE id IN (${Prisma.join(typeIds)}) ORDER BY id FOR SHARE`;
                        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
                        const booking = await tx.booking.findUnique({
                            where: { id },
                            include: { rooms: { orderBy: { position: 'asc' } } },
                        });
                        if (!booking) missing();
                        if (booking.status === 'CANCELLED') {
                            if (actor.kind === 'GUEST')
                                await lockAndAuthorizeBookingManagement(tx, actor.token, id);
                            return {
                                bookingId: booking.id,
                                reference: booking.reference,
                                status: booking.status,
                                cancelledAt: booking.cancelledAt,
                            };
                        }
                        if (booking.status !== 'CONFIRMED')
                            throw new HttpError(
                                409,
                                'BOOKING_NOT_CANCELLABLE',
                                'Only a confirmed booking can be cancelled.',
                            );
                        const inventory = await tx.$queryRaw<{ stay_date: Date }[]>`
                        SELECT stay_date FROM room_inventory_days
                        WHERE room_type_id IN (${Prisma.join(typeIds)}) AND stay_date >= ${booking.checkIn}::date AND stay_date < ${booking.checkOut}::date
                        ORDER BY room_type_id, stay_date FOR UPDATE`;
                        const nights = await tx.bookingNight.findMany({
                            where: {
                                bookingId: id,
                                stayDate: { gte: booking.checkIn, lt: booking.checkOut },
                            },
                            orderBy: [{ roomPosition: 'asc' }, { stayDate: 'asc' }],
                        });
                        const dates = getStayDates(
                            booking.checkIn.toISOString().slice(0, 10),
                            booking.checkOut.toISOString().slice(0, 10),
                        );
                        if (
                            inventory.length !== dates.length * typeIds.length ||
                            nights.length !== dates.length * booking.rooms.length ||
                            nights.some(
                                (night, index) =>
                                    night.releasedAt !== null ||
                                    night.roomPosition !==
                                        booking.rooms[Math.floor(index / dates.length)]?.position ||
                                    night.stayDate.toISOString().slice(0, 10) !==
                                        dates[index % dates.length],
                            )
                        )
                            allocationConflict();
                        // A guest grant may have expired/revoked while this request waited for inventory.
                        if (actor.kind === 'GUEST')
                            await lockAndAuthorizeBookingManagement(tx, actor.token, id);
                        // Check real database time after waiting on all inventory locks, never the preview time.
                        const clock = await tx.$queryRaw<
                            { now: Date }[]
                        >`SELECT clock_timestamp() AS now`;
                        if (
                            !cancellationDecision(
                                booking.status,
                                booking.cancellationDeadlineAt,
                                clock[0].now,
                            ).canCancel
                        )
                            throw new HttpError(
                                409,
                                'CANCELLATION_DEADLINE_PASSED',
                                'The accepted cancellation deadline has passed. This booking was not cancelled.',
                            );
                        // Clock corrections must not place a recorded cancellation before creation.
                        // Deadline authorization above still uses fresh, unclamped database time.
                        const recordedAt = new Date(
                            Math.max(clock[0].now.getTime(), booking.createdAt.getTime()),
                        );
                        const released = await tx.bookingNight.updateMany({
                            where: { bookingId: id, releasedAt: null },
                            data: { releasedAt: recordedAt },
                        });
                        if (released.count !== nights.length) allocationConflict();
                        const cancelled = await tx.booking.update({
                            where: { id },
                            data: {
                                status: 'CANCELLED',
                                cancelledAt: recordedAt,
                                version: { increment: 1 },
                            },
                            select: receiptFields,
                        });
                        if (booking.rooms.length > 1)
                            await tx.bookingRoom.updateMany({
                                where: { bookingId: id },
                                data: { status: 'CANCELLED' },
                            });
                        await tx.bookingRoomNight.updateMany({
                            where: { bookingId: id, releasedAt: null },
                            data: { releasedAt: recordedAt },
                        });
                        await tx.bookingEvent.create({
                            data: {
                                bookingId: id,
                                eventType: 'CANCELLED',
                                previousStatus: 'CONFIRMED',
                                newStatus: 'CANCELLED',
                                reason,
                                staffUserId: actor.kind === 'STAFF' ? actor.staffId : null,
                                createdAt: recordedAt,
                            },
                        });
                        await enqueueBookingNotification(
                            tx,
                            id,
                            'BOOKING_CANCELLED',
                            notificationChannel,
                        );
                        return {
                            bookingId: cancelled.id,
                            reference: cancelled.reference,
                            status: cancelled.status,
                            cancelledAt: cancelled.cancelledAt,
                        };
                    },
                    { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 },
                );
            } catch (error) {
                if (
                    error instanceof Prisma.PrismaClientKnownRequestError &&
                    error.code === 'P2010' &&
                    error.meta?.code === '55P03'
                )
                    throw new HttpError(
                        503,
                        'BOOKING_BUSY',
                        'This booking is busy. Reload it before trying again.',
                    );
                throw error;
            }
        },
    };
}
