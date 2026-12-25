import { z } from 'zod';
import { DAY_IN_MILLISECONDS, toCalendarDate } from '../../shared/utils/stay-dates.js';

const uuid = z.uuid();
export const staffOverviewQuerySchema = z.object({ date: z.iso.date().optional() }).strict();
export const staffRoomNightsQuerySchema = z
    .strictObject({ start: z.iso.date(), end: z.iso.date() })
    .refine(({ start, end }) => {
        const nights =
            (toCalendarDate(end).getTime() - toCalendarDate(start).getTime()) / DAY_IN_MILLISECONDS;
        return start >= '0001-01-01' && nights >= 1 && nights <= 31;
    }, 'Choose 1–31 hotel nights with an exclusive end date.');

const cursor = z
    .string()
    .max(47)
    .regex(/^\d{4}-\d{2}-\d{2}_[0-9a-f-]{36}$/i)
    .transform((value) => ({ checkIn: value.slice(0, 10), id: value.slice(11) }))
    .pipe(z.object({ checkIn: z.iso.date(), id: uuid }));
export const staffBookingParamsSchema = z.object({ id: uuid }).strict();
export const staffCancellationSchema = z
    .object({ reason: z.string().trim().min(1).max(500) })
    .strict();
export const staffBookingsQuerySchema = z
    .object({
        arrivalFrom: z.iso.date(),
        arrivalTo: z.iso.date(),
        status: z
            .enum([
                'PENDING_PAYMENT',
                'CONFIRMED',
                'CANCELLED',
                'CHECKED_IN',
                'CHECKED_OUT',
                'NO_SHOW',
            ])
            .optional(),
        reference: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^H-[0-9A-F]{24}$/)
            .optional(),
        needsRoom: z.literal('true').optional(),
        cursor: cursor.optional(),
        limit: z
            .string()
            .regex(/^[1-9]\d*$/)
            .transform(Number)
            .pipe(z.number().int().min(1).max(50))
            .default(20),
    })
    .strict()
    .refine((value) => {
        const nights =
            (toCalendarDate(value.arrivalTo).getTime() -
                toCalendarDate(value.arrivalFrom).getTime()) /
            DAY_IN_MILLISECONDS;
        return nights >= 1 && nights <= 93;
    }, 'Select an arrival range of 1–93 days, with an exclusive end.');
export type StaffBookingsQuery = z.infer<typeof staffBookingsQuerySchema>;
