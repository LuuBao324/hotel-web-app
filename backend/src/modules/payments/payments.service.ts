import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient, type PaymentKind } from '../../generated/prisma/client.js';
import { serviceChargesVnd } from '../hotel-services/booking-service-charges.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';
import { paymentReceipt, type PaymentInput } from './payments.schemas.js';

function conflict(code: string, message: string): never {
    throw new HttpError(409, code, message);
}
function totals(entries: { kind: PaymentKind; amountVnd: bigint }[], total: bigint) {
    let collected = 0n;
    let refunded = 0n;
    for (const entry of entries) {
        if (entry.kind === 'COLLECTION') collected += entry.amountVnd;
        else refunded += entry.amountVnd;
    }
    const net = collected - refunded;
    return {
        totalVnd: total.toString(),
        collectedVnd: collected.toString(),
        refundedVnd: refunded.toString(),
        netPaidVnd: net.toString(),
        outstandingVnd: (total > net ? total - net : 0n).toString(),
        creditVnd: (net > total ? net - total : 0n).toString(),
    };
}
export function createPaymentsService(database: PrismaClient, onlineAvailable = false) {
    return {
        async read(id: string) {
            return database.$transaction(
                async (tx) => {
                    const booking = await tx.booking.findUnique({
                        where: { id },
                        select: { totalVnd: true, version: true, status: true },
                    });
                    if (!booking)
                        throw new HttpError(
                            404,
                            'BOOKING_NOT_FOUND',
                            'The booking does not exist.',
                        );
                    const entries = await tx.bookingPayment.findMany({
                        where: { bookingId: id },
                        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                    });
                    const charges = await serviceChargesVnd(tx, id);
                    const balance = totals(entries, booking.totalVnd + charges);
                    const [clock] = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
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
                    return {
                        bookingId: id,
                        bookingVersion: booking.version,
                        currency: 'VND' as const,
                        agreementTotalVnd: booking.totalVnd.toString(),
                        serviceChargesVnd: charges.toString(),
                        ...balance,
                        canCollect:
                            ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'].includes(booking.status) &&
                            BigInt(balance.outstandingVnd) > 0n &&
                            entries.length < 200,
                        onlineAvailable,
                        sandboxPaidVnd: sandboxPaid.toString(),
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
                        entries: entries.map((entry) => ({
                            id: entry.id,
                            kind: entry.kind,
                            method: entry.method,
                            amountVnd: entry.amountVnd.toString(),
                            externalReference: entry.externalReference,
                            note: entry.note,
                            staffUserId: entry.staffUserId,
                            operationId: entry.operationId,
                            createdAt: entry.createdAt.toISOString(),
                        })),
                    };
                },
                { isolationLevel: 'RepeatableRead' },
            );
        },
        async record(id: string, input: PaymentInput, kind: PaymentKind, staffId: string) {
            const digest = createHash('sha256')
                .update(
                    JSON.stringify([
                        id,
                        staffId,
                        kind,
                        input.expectedVersion,
                        input.amountVnd,
                        input.method,
                        input.externalReference ?? null,
                        input.note,
                    ]),
                )
                .digest('hex');
            try {
                return await database.$transaction(
                    async (tx) => {
                        await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
                        await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR SHARE`;
                        const staff = await tx.staffUser.findUnique({
                            where: { id: staffId },
                            select: { isActive: true, role: true },
                        });
                        assertStaffPermissions(
                            staff,
                            kind === 'REFUND' ? ['ADMIN'] : ['ADMIN', 'RECEPTIONIST'],
                        );
                        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
                        const booking = await tx.booking.findUnique({ where: { id } });
                        if (!booking)
                            throw new HttpError(
                                404,
                                'BOOKING_NOT_FOUND',
                                'The booking does not exist.',
                            );
                        const previous = await tx.bookingPayment.findUnique({
                            where: { operationId: input.operationId },
                        });
                        if (previous) {
                            if (previous.requestDigest !== digest)
                                conflict(
                                    'IDEMPOTENCY_CONFLICT',
                                    'This operation key was used for a different payment request.',
                                );
                            return paymentReceipt.parse(previous.result);
                        }
                        if (booking.version !== input.expectedVersion)
                            conflict(
                                'BOOKING_CHANGED',
                                'The booking changed. Reload before recording a payment.',
                            );
                        const entries = await tx.bookingPayment.findMany({
                            where: { bookingId: id },
                            select: { kind: true, amountVnd: true },
                        });
                        if (entries.length >= 200)
                            conflict(
                                'PAYMENT_HISTORY_LIMIT',
                                'This booking reached its payment entry limit. Contact an administrator.',
                            );
                        const balance = totals(
                            entries,
                            booking.totalVnd + (await serviceChargesVnd(tx, id)),
                        );
                        const amount = BigInt(input.amountVnd);
                        if (kind === 'COLLECTION') {
                            if (
                                !['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'].includes(booking.status)
                            )
                                conflict(
                                    'PAYMENT_STATE_INVALID',
                                    'New collections are unavailable for cancelled or no-show bookings.',
                                );
                            if (amount > BigInt(balance.outstandingVnd))
                                conflict(
                                    'PAYMENT_EXCEEDS_BALANCE',
                                    'The collection exceeds the remaining booking balance.',
                                );
                        } else if (amount > BigInt(balance.netPaidVnd))
                            conflict(
                                'REFUND_EXCEEDS_PAID',
                                'The refund exceeds the net amount received.',
                            );
                        const saved = await tx.booking.update({
                            where: { id },
                            data: { version: { increment: 1 } },
                        });
                        const receipt = {
                            bookingId: id,
                            entryId: randomUUID(),
                            operationId: input.operationId,
                            kind,
                            amountVnd: input.amountVnd,
                            bookingVersion: saved.version,
                        };
                        await tx.bookingPayment.create({
                            data: {
                                id: receipt.entryId,
                                bookingId: id,
                                staffUserId: staffId,
                                kind,
                                method: input.method,
                                amountVnd: amount,
                                externalReference: input.externalReference,
                                note: input.note,
                                operationId: input.operationId,
                                requestDigest: digest,
                                result: receipt,
                            },
                        });
                        return receipt;
                    },
                    { maxWait: 5000, timeout: 15000 },
                );
            } catch (error) {
                if (error instanceof Prisma.PrismaClientKnownRequestError) {
                    if (error.code === 'P2002')
                        conflict(
                            'IDEMPOTENCY_CONFLICT',
                            'This operation key was used concurrently. Retry the original request.',
                        );
                    if (error.code === 'P2010' && error.meta?.code === '55P03')
                        throw new HttpError(
                            503,
                            'BOOKING_BUSY',
                            'This booking is busy. Retry the same payment request.',
                        );
                }
                throw error;
            }
        },
    };
}
