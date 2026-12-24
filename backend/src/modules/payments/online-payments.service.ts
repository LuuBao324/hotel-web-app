import { createHash, randomUUID } from 'node:crypto';
import {
    Prisma,
    type NotificationChannel,
    type PrismaClient,
} from '../../generated/prisma/client.js';
import { z } from 'zod';
import { serviceChargesVnd } from '../hotel-services/booking-service-charges.js';
import { HttpError } from '../../shared/errors/http-error.js';
import {
    authorizeBookingManagement,
    lockAndAuthorizeBookingManagement,
} from '../bookings/booking-access.service.js';
import { inventoryTime } from '../bookings/booking-inventory.js';
import { enqueueBookingNotification } from '../notifications/enqueue-notification.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import {
    decodeVnpayReference,
    verifyVnpayQuery,
    vnpayPaymentUrl,
    type VnpayConfig,
} from './vnpay.js';

export const onlinePaymentInput = z
    .object({
        operationId: z.uuid(),
        expectedVersion: z.number().int().positive(),
        acknowledged: z.literal(true),
    })
    .strict();
type OnlineInput = z.infer<typeof onlinePaymentInput>;
type Actor = { kind: 'STAFF'; staffId: string } | { kind: 'GUEST'; token: string };
export function createOnlinePaymentsService(
    database: PrismaClient,
    config: VnpayConfig | null,
    notificationChannel: NotificationChannel = 'LOCAL',
) {
    function configured(): VnpayConfig {
        if (!config)
            throw new HttpError(503, 'VNPAY_NOT_CONFIGURED', 'VNPAY Sandbox is not configured.');
        return config;
    }
    return {
        async checkoutStatus(id: string) {
            return database.$transaction(async (tx) => {
                const attempt = await tx.paymentAttempt.findUnique({
                    where: { id, isCheckout: true },
                    select: { status: true, expiresAt: true, requiresReview: true },
                });
                if (!attempt)
                    throw new HttpError(404, 'CHECKOUT_NOT_FOUND', 'Checkout does not exist.');
                return {
                    status:
                        attempt.status === 'PENDING' &&
                        attempt.expiresAt <= (await inventoryTime(tx))
                            ? 'EXPIRED'
                            : attempt.status,
                    requiresReview: attempt.requiresReview,
                };
            });
        },
        async guestSummary(id: string, token: string) {
            return database.$transaction(
                async (tx) => {
                    await authorizeBookingManagement(tx, token, id);
                    const booking = await tx.booking.findUniqueOrThrow({
                        where: { id },
                        select: { version: true, totalVnd: true, status: true },
                    });
                    const entries = await tx.bookingPayment.findMany({
                        where: { bookingId: id },
                        select: { kind: true, amountVnd: true },
                    });
                    const paid = entries.reduce(
                        (sum, entry) =>
                            sum +
                            (entry.kind === 'COLLECTION' ? entry.amountVnd : -entry.amountVnd),
                        0n,
                    );
                    const attempts = await tx.paymentAttempt.findMany({
                        where: { bookingId: id },
                        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                    });
                    const sandboxPaid = attempts.reduce(
                        (sum, attempt) =>
                            sum +
                            (attempt.status === 'SUCCEEDED' &&
                            !(attempt.isCheckout && attempt.requiresReview)
                                ? attempt.amountVnd
                                : 0n),
                        0n,
                    );
                    const charges = await serviceChargesVnd(tx, id);
                    const total = booking.totalVnd + charges;
                    const remaining = total - paid - sandboxPaid;
                    const [clock] = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    return {
                        bookingId: id,
                        bookingVersion: booking.version,
                        currency: 'VND',
                        totalVnd: total.toString(),
                        serviceChargesVnd: charges.toString(),
                        netPaidVnd: paid.toString(),
                        sandboxPaidVnd: sandboxPaid.toString(),
                        sandboxRemainingVnd: (remaining > 0n ? remaining : 0n).toString(),
                        onlineAvailable: Boolean(config),
                        canStart:
                            Boolean(config) &&
                            remaining > 0n &&
                            ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'].includes(booking.status),
                        attempts: attempts.map((attempt) => ({
                            id: attempt.id,
                            status:
                                attempt.status === 'PENDING' && attempt.expiresAt <= clock.now
                                    ? 'EXPIRED'
                                    : attempt.status,
                            amountVnd: attempt.amountVnd.toString(),
                            expiresAt: attempt.expiresAt.toISOString(),
                            requiresReview: attempt.requiresReview,
                        })),
                    };
                },
                { isolationLevel: 'RepeatableRead' },
            );
        },
        async create(id: string, input: OnlineInput, actor: Actor, ip: string) {
            const provider = configured();
            const digest = createHash('sha256')
                .update(
                    JSON.stringify([
                        id,
                        actor.kind,
                        actor.kind === 'STAFF' ? actor.staffId : null,
                        input.expectedVersion,
                    ]),
                )
                .digest('hex');
            return database.$transaction(
                async (tx) => {
                    await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
                    if (actor.kind === 'STAFF') {
                        await tx.$queryRaw`SELECT id FROM staff_users WHERE id=${actor.staffId}::uuid FOR SHARE`;
                        const staff = await tx.staffUser.findUnique({
                            where: { id: actor.staffId },
                            select: { role: true, isActive: true },
                        });
                        assertStaffPermissions(staff, ['ADMIN', 'RECEPTIONIST']);
                    }
                    await tx.$queryRaw`SELECT id FROM bookings WHERE id=${id}::uuid FOR UPDATE`;
                    if (actor.kind === 'GUEST')
                        await lockAndAuthorizeBookingManagement(tx, actor.token, id);
                    const booking = await tx.booking.findUnique({ where: { id } });
                    if (!booking)
                        throw new HttpError(
                            404,
                            'BOOKING_NOT_FOUND',
                            'The booking does not exist.',
                        );
                    const [clock] = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    const previous = await tx.paymentAttempt.findUnique({
                        where: { operationId: input.operationId },
                    });
                    if (previous && previous.requestDigest !== digest)
                        throw new HttpError(
                            409,
                            'IDEMPOTENCY_CONFLICT',
                            'This key belongs to a different sandbox request.',
                        );
                    if (previous)
                        return {
                            attemptId: previous.id,
                            amountVnd: previous.amountVnd.toString(),
                            expiresAt: previous.expiresAt.toISOString(),
                            paymentUrl: previous.paymentUrl,
                            status:
                                previous.status === 'PENDING' && previous.expiresAt <= clock.now
                                    ? 'EXPIRED'
                                    : previous.status,
                            sandbox: true as const,
                        };
                    if (booking.version !== input.expectedVersion)
                        throw new HttpError(
                            409,
                            'BOOKING_CHANGED',
                            'Reload the booking before starting payment.',
                        );
                    if (!['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'].includes(booking.status))
                        throw new HttpError(
                            409,
                            'PAYMENT_STATE_INVALID',
                            'This booking cannot start a payment.',
                        );
                    await tx.paymentAttempt.updateMany({
                        where: { bookingId: id, status: 'PENDING', expiresAt: { lte: clock.now } },
                        data: { status: 'EXPIRED' },
                    });
                    const attempts = await tx.paymentAttempt.findMany({ where: { bookingId: id } });
                    if (attempts.length >= 200)
                        throw new HttpError(
                            409,
                            'PAYMENT_HISTORY_LIMIT',
                            'The sandbox attempt limit was reached.',
                        );
                    if (attempts.some((attempt) => attempt.status === 'PENDING'))
                        throw new HttpError(
                            409,
                            'PAYMENT_PENDING',
                            'A sandbox payment is already pending. Wait for its result or expiry.',
                        );
                    const entries = await tx.bookingPayment.findMany({
                        where: { bookingId: id },
                        select: { kind: true, amountVnd: true },
                    });
                    const paid = entries.reduce(
                        (sum, entry) =>
                            sum +
                            (entry.kind === 'COLLECTION' ? entry.amountVnd : -entry.amountVnd),
                        0n,
                    );
                    const sandboxPaid = attempts.reduce(
                        (sum, attempt) =>
                            sum +
                            (attempt.status === 'SUCCEEDED' &&
                            !(attempt.isCheckout && attempt.requiresReview)
                                ? attempt.amountVnd
                                : 0n),
                        0n,
                    );
                    const remaining =
                        booking.totalVnd + (await serviceChargesVnd(tx, id)) - paid - sandboxPaid;
                    if (remaining <= 0n)
                        throw new HttpError(
                            409,
                            'PAYMENT_EXCEEDS_BALANCE',
                            'No remaining sandbox balance is available.',
                        );
                    if (remaining > 9999999999n)
                        throw new HttpError(
                            422,
                            'PAYMENT_AMOUNT_LIMIT',
                            'The remaining amount exceeds the sandbox provider limit.',
                        );
                    const draft = {
                        id: randomUUID(),
                        amountVnd: remaining,
                        createdAt: clock.now,
                        expiresAt: new Date(clock.now.getTime() + 15 * 60 * 1000),
                    };
                    const paymentUrl = vnpayPaymentUrl(provider, draft, ip);
                    const attempt = await tx.paymentAttempt.create({
                        data: {
                            ...draft,
                            bookingId: id,
                            operationId: input.operationId,
                            requestDigest: digest,
                            merchantCode: provider.merchantCode,
                            paymentUrl,
                        },
                    });
                    return {
                        attemptId: attempt.id,
                        amountVnd: remaining.toString(),
                        expiresAt: attempt.expiresAt.toISOString(),
                        paymentUrl,
                        status: attempt.status,
                        sandbox: true as const,
                    };
                },
                { timeout: 15000 },
            );
        },
        async ipn(raw: unknown) {
            const provider = configured();
            const values = verifyVnpayQuery(raw, provider);
            if (!values) return { RspCode: '97', Message: 'Invalid signature or payload' };
            const attemptId = decodeVnpayReference(values.vnp_TxnRef);
            if (!attemptId) return { RspCode: '97', Message: 'Invalid reference' };
            const locator = await database.paymentAttempt.findUnique({
                where: { id: attemptId },
                select: { bookingId: true, isCheckout: true },
            });
            if (!locator) return { RspCode: '01', Message: 'Order not found' };
            return database.$transaction(
                async (tx) => {
                    await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
                    if (locator.isCheckout) {
                        const units = await tx.bookingRoom.findMany({
                            where: { bookingId: locator.bookingId },
                            select: { roomTypeId: true },
                        });
                        const types = [...new Set(units.map((unit) => unit.roomTypeId))];
                        await tx.$queryRaw`SELECT id FROM room_types WHERE id IN (${Prisma.join(types)}) ORDER BY id FOR SHARE`;
                    }
                    await tx.$queryRaw`SELECT id FROM bookings WHERE id=${locator.bookingId}::uuid FOR UPDATE`;
                    const attempt = await tx.paymentAttempt.findUniqueOrThrow({
                        where: { id: attemptId },
                    });
                    if (
                        attempt.merchantCode !== values.vnp_TmnCode ||
                        (attempt.amountVnd * 100n).toString() !== values.vnp_Amount
                    )
                        return { RspCode: '04', Message: 'Invalid amount or merchant' };
                    const success =
                        values.vnp_ResponseCode === '00' && values.vnp_TransactionStatus === '00';
                    if (success && /^0+$/.test(values.vnp_TransactionNo))
                        return { RspCode: '97', Message: 'Invalid transaction number' };
                    const digest = createHash('sha256')
                        .update(values.vnp_SecureHash.toLowerCase())
                        .digest('hex');
                    if (attempt.callbackDigest === digest)
                        return attempt.isCheckout
                            ? { RspCode: '00', Message: 'Confirm success' }
                            : { RspCode: '02', Message: 'Order already confirmed' };
                    if (attempt.status === 'SUCCEEDED') {
                        await tx.paymentAttempt.update({
                            where: { id: attempt.id },
                            data: { requiresReview: true },
                        });
                        return { RspCode: '99', Message: 'Conflicting result requires review' };
                    }
                    const booking = await tx.booking.findUniqueOrThrow({
                        where: { id: locator.bookingId },
                    });
                    if (attempt.isCheckout) {
                        await tx.$queryRaw`SELECT i.room_type_id, i.stay_date
                            FROM room_inventory_days i
                            WHERE EXISTS (SELECT 1 FROM booking_nights n
                                WHERE n.booking_id = ${booking.id}::uuid
                                  AND n.room_type_id = i.room_type_id AND n.stay_date = i.stay_date)
                            ORDER BY i.room_type_id, i.stay_date FOR UPDATE`;
                        if (success) {
                            // Serialize claims to a provider transaction number across reservations.
                            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${values.vnp_TransactionNo}, 421))`;
                            const previous = await tx.paymentAttempt.findUnique({
                                where: { providerTransactionId: values.vnp_TransactionNo },
                            });
                            if (previous && previous.id !== attempt.id) {
                                await tx.paymentAttempt.update({
                                    where: { id: attempt.id },
                                    data: { requiresReview: true },
                                });
                                return { RspCode: '99', Message: 'Transaction already assigned' };
                            }
                        }
                        const now = await inventoryTime(tx);
                        const [inventory] = await tx.$queryRaw<[{ available: boolean }]>`
                            WITH held AS (
                                SELECT room_type_id, stay_date, count(*) AS quantity
                                FROM booking_nights
                                WHERE booking_id = ${booking.id}::uuid AND released_at IS NULL
                                GROUP BY room_type_id, stay_date
                            )
                            SELECT NOT EXISTS (
                                SELECT 1 FROM held
                                JOIN room_inventory_days i USING (room_type_id, stay_date)
                                WHERE i.allotment - i.blocked - room_maintenance_count(i.room_type_id, i.stay_date) < held.quantity + (
                                    SELECT count(*) FROM booking_nights n
                                    JOIN bookings b ON b.id = n.booking_id
                                    WHERE n.room_type_id = held.room_type_id
                                      AND n.stay_date = held.stay_date
                                      AND n.booking_id <> ${booking.id}::uuid
                                      AND n.released_at IS NULL
                                      AND (b.hold_expires_at IS NULL OR b.hold_expires_at > ${now})
                                )
                            ) AS available`;
                        const active =
                            !attempt.requiresReview &&
                            attempt.status === 'PENDING' &&
                            booking.status === 'PENDING_PAYMENT' &&
                            booking.holdExpiresAt !== null &&
                            booking.holdExpiresAt > now &&
                            attempt.expiresAt > now &&
                            inventory.available;
                        await tx.paymentAttempt.update({
                            where: { id: attempt.id },
                            data: {
                                status: success ? 'SUCCEEDED' : 'FAILED',
                                responseCode: values.vnp_ResponseCode,
                                callbackDigest: digest,
                                resolvedAt: now,
                                requiresReview: attempt.requiresReview || (success && !active),
                                ...(success
                                    ? { providerTransactionId: values.vnp_TransactionNo }
                                    : {}),
                            },
                        });
                        if (success && active) {
                            await tx.booking.update({
                                where: { id: booking.id },
                                data: {
                                    status: 'CONFIRMED',
                                    holdExpiresAt: null,
                                    version: { increment: 1 },
                                },
                            });
                            await tx.bookingRoom.updateMany({
                                where: { bookingId: booking.id },
                                data: { status: 'CONFIRMED' },
                            });
                            await tx.bookingEvent.create({
                                data: {
                                    bookingId: booking.id,
                                    eventType: 'CREATED',
                                    newStatus: 'CONFIRMED',
                                    createdAt: now,
                                },
                            });
                            await enqueueBookingNotification(
                                tx,
                                booking.id,
                                'BOOKING_CONFIRMED',
                                notificationChannel,
                            );
                        } else if (!success && active) {
                            await tx.booking.update({
                                where: { id: booking.id },
                                data: { holdExpiresAt: now },
                            });
                        }
                        return { RspCode: '00', Message: 'Confirm success' };
                    }
                    const entries = await tx.bookingPayment.findMany({
                        where: { bookingId: locator.bookingId },
                        select: { kind: true, amountVnd: true },
                    });
                    const paid = entries.reduce(
                        (sum, entry) =>
                            sum +
                            (entry.kind === 'COLLECTION' ? entry.amountVnd : -entry.amountVnd),
                        0n,
                    );
                    const priorSuccess = await tx.paymentAttempt.findMany({
                        where: {
                            bookingId: locator.bookingId,
                            status: 'SUCCEEDED',
                            id: { not: attempt.id },
                        },
                        select: { amountVnd: true },
                    });
                    const available =
                        booking.totalVnd +
                        (await serviceChargesVnd(tx, booking.id)) -
                        paid -
                        priorSuccess.reduce((sum, row) => sum + row.amountVnd, 0n);
                    const [clock] = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    const other = success
                        ? await tx.paymentAttempt.findUnique({
                              where: { providerTransactionId: values.vnp_TransactionNo },
                          })
                        : null;
                    if (other && other.id !== attempt.id) {
                        await tx.paymentAttempt.update({
                            where: { id: attempt.id },
                            data: { requiresReview: true },
                        });
                        return { RspCode: '99', Message: 'Transaction already assigned' };
                    }
                    await tx.paymentAttempt.update({
                        where: { id: attempt.id },
                        data: {
                            status: success ? 'SUCCEEDED' : 'FAILED',
                            responseCode: values.vnp_ResponseCode,
                            ...(success ? { providerTransactionId: values.vnp_TransactionNo } : {}),
                            callbackDigest: digest,
                            requiresReview:
                                success &&
                                (attempt.status !== 'PENDING' ||
                                    attempt.expiresAt <= clock.now ||
                                    !['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'].includes(
                                        booking.status,
                                    ) ||
                                    attempt.amountVnd > available),
                            resolvedAt: clock.now,
                        },
                    });
                    // Sandbox results never create real collection entries or change inventory.
                    return { RspCode: '00', Message: 'Confirm success' };
                },
                { timeout: 15000 },
            );
        },
    };
}
