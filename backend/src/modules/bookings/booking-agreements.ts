import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { getStayDates } from '../../shared/utils/stay-dates.js';

const money = z.string().regex(/^(0|[1-9]\d{0,13})$/);
const nightlyRate = z.object({ date: z.iso.date(), priceVnd: money });

export function orderNightlyRates(
    nights: { stayDate: Date; priceVnd: number }[],
    checkIn: Date,
    checkOut: Date,
) {
    const totals = new Map<string, bigint>();
    for (const night of nights) {
        if (night.stayDate < checkIn || night.stayDate >= checkOut) continue;
        const date = night.stayDate.toISOString().slice(0, 10);
        totals.set(date, (totals.get(date) ?? 0n) + BigInt(night.priceVnd));
    }
    return [...totals]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, price]) => ({ date, priceVnd: String(price) }));
}
export const agreementSnapshotSchema = z
    .object({
        roomTypeId: z.int().positive(),
        checkIn: z.iso.date(),
        checkOut: z.iso.date(),
        guests: z.int().positive().max(20),
        roomName: z.string().min(1),
        nightlyRates: z.array(nightlyRate).min(1).max(30),
        rooms: z
            .array(
                z.object({
                    position: z.int().min(1).max(4),
                    roomTypeId: z.int().positive(),
                    roomName: z.string().min(1),
                    guests: z.int().min(1).max(20).optional(),
                    nightlyRates: z.array(nightlyRate).min(1).max(30),
                }),
            )
            .min(2)
            .max(4)
            .optional(),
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
        if (value.rooms) {
            if (
                value.rooms.some((room) => room.guests !== undefined) &&
                (!value.rooms.every((room) => room.guests !== undefined) ||
                    value.rooms.reduce((sum, room) => sum + (room.guests ?? 0), 0) !== value.guests)
            )
                context.addIssue({
                    code: 'custom',
                    message: 'Room guest counts do not match the accepted party.',
                });
            const totals = new Map<string, bigint>();
            for (const [index, room] of value.rooms.entries()) {
                if (
                    room.position !== index + 1 ||
                    room.nightlyRates.length !== dates.length ||
                    room.nightlyRates.some((night, i) => night.date !== dates[i])
                ) {
                    context.addIssue({
                        code: 'custom',
                        message: 'Inconsistent room nightly rates.',
                    });
                    return;
                }
                for (const night of room.nightlyRates)
                    totals.set(night.date, (totals.get(night.date) ?? 0n) + BigInt(night.priceVnd));
            }
            if (
                value.nightlyRates.some(
                    (night) => totals.get(night.date) !== BigInt(night.priceVnd),
                )
            )
                context.addIssue({
                    code: 'custom',
                    message: 'Room totals do not match the accepted nightly rates.',
                });
        }
    });

export async function ensureCurrentAgreement(tx: Prisma.TransactionClient, bookingId: string) {
    const existing = await tx.bookingAgreement.findFirst({
        where: { bookingId },
        orderBy: { version: 'desc' },
    });
    if (existing) return existing;
    const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { nights: true, rooms: { orderBy: { position: 'asc' } } },
    });
    const snapshot = agreementSnapshotSchema.parse({
        roomTypeId: booking.roomTypeId,
        checkIn: booking.checkIn.toISOString().slice(0, 10),
        checkOut: booking.checkOut.toISOString().slice(0, 10),
        guests: booking.guests,
        roomName:
            booking.rooms.length > 1 ? `${booking.rooms.length} rooms` : booking.roomNameSnapshot,
        nightlyRates: orderNightlyRates(booking.nights, booking.checkIn, booking.checkOut),
        ...(booking.rooms.length > 1
            ? {
                  rooms: booking.rooms.map((room) => ({
                      position: room.position,
                      roomTypeId: room.roomTypeId,
                      roomName: room.roomNameSnapshot,
                      ...(room.guestCount !== null ? { guests: room.guestCount } : {}),
                      nightlyRates: orderNightlyRates(
                          booking.nights.filter((night) => night.roomPosition === room.position),
                          booking.checkIn,
                          booking.checkOut,
                      ),
                  })),
              }
            : {}),
        totalVnd: String(booking.totalVnd),
        currency: booking.currency,
        policy: booking.policySnapshot,
        cancellationDeadlineAt: booking.cancellationDeadlineAt.toISOString(),
    });
    return tx.bookingAgreement.create({
        data: { bookingId, version: booking.version, snapshot, createdAt: booking.createdAt },
    });
}
