import { z } from 'zod';
import { DAY_IN_MILLISECONDS, toCalendarDate } from '../../shared/utils/stay-dates.js';

const range = {
    start: z.iso.date(),
    end: z.iso.date(),
};
function validRange(value: { start: string; end: string }): boolean {
    const nights =
        (toCalendarDate(value.end).getTime() - toCalendarDate(value.start).getTime()) /
        DAY_IN_MILLISECONDS;
    return nights >= 1 && nights <= 31;
}
export const calendarQuerySchema = z
    .object(range)
    .strict()
    .refine(validRange, 'Select 1–31 nights; the end date is exclusive.');
export const calendarUpdateSchema = z
    .object({
        ...range,
        expectedVersion: z.number().int().min(1).max(2147483646),
        pricePerNight: z.number().int().min(0).max(2147483647),
        allotment: z.number().int().min(0).max(10000),
        blocked: z.number().int().min(0).max(10000),
        stopSell: z.boolean(),
    })
    .strict()
    .refine(validRange, 'Select 1–31 nights; the end date is exclusive.')
    .refine(
        (value) => value.blocked <= value.allotment,
        'Blocked rooms cannot exceed total rooms.',
    );
export type CalendarRange = z.infer<typeof calendarQuerySchema>;
export type CalendarUpdate = z.infer<typeof calendarUpdateSchema>;
