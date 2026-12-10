import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { getStayDates } from '../../shared/utils/stay-dates.js';

const money = z.string().regex(/^(0|[1-9]\d{0,13})$/);
export const agreementSnapshotSchema = z
    .object({
        roomTypeId: z.int().positive(),
        checkIn: z.iso.date(),
        checkOut: z.iso.date(),
        guests: z.int().positive().max(20),
        roomName: z.string().min(1),
        nightlyRates: z
            .array(z.object({ date: z.iso.date(), priceVnd: money }))
            .min(1)
            .max(30),
        totalVnd: money,
        currency: z.literal('VND'),
        policy: z.object({ version: z.string().min(1), terms: z.string().min(1) }),
        cancellationDeadlineAt: z.iso.datetime(),
    })
    .superRefine((value, context) => {
        const duration = (Date.parse(value.checkOut) - Date.parse(value.checkIn)) / 86400000;
        if (duration < 1 || duration > 30) {
            context.addIssue({ code: 'custom', message: 'Invalid agreement dates.' });
            return;
        }
        const dates = getStayDates(value.checkIn, value.checkOut);
        if (
            value.nightlyRates.length !== dates.length ||
            value.nightlyRates.some((night, index) => night.date !== dates[index]) ||
            value.nightlyRates.reduce((sum, night) => sum + BigInt(night.priceVnd), 0n) !==
                BigInt(value.totalVnd)
        )
            context.addIssue({ code: 'custom', message: 'Inconsistent accepted nightly rates.' });
    });

export async function ensureCurrentAgreement(tx: Prisma.TransactionClient, bookingId: string) {
    const existing = await tx.bookingAgreement.findFirst({
        where: { bookingId },
        orderBy: { version: 'desc' },
    });
    if (existing) return existing;
    const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { nights: { orderBy: { stayDate: 'asc' } } },
    });
    const snapshot = agreementSnapshotSchema.parse({
        roomTypeId: booking.roomTypeId,
        checkIn: booking.checkIn.toISOString().slice(0, 10),
        checkOut: booking.checkOut.toISOString().slice(0, 10),
        guests: booking.guests,
        roomName: booking.roomNameSnapshot,
        nightlyRates: booking.nights
            .filter(
                (night) => night.stayDate >= booking.checkIn && night.stayDate < booking.checkOut,
            )
            .map((night) => ({
                date: night.stayDate.toISOString().slice(0, 10),
                priceVnd: String(night.priceVnd),
            })),
        totalVnd: String(booking.totalVnd),
        currency: booking.currency,
        policy: booking.policySnapshot,
        cancellationDeadlineAt: booking.cancellationDeadlineAt.toISOString(),
    });
    return tx.bookingAgreement.create({
        data: { bookingId, version: booking.version, snapshot, createdAt: booking.createdAt },
    });
}
