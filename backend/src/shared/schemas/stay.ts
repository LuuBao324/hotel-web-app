import { z } from 'zod';
import { DAY_IN_MILLISECONDS, toCalendarDate } from '../utils/stay-dates.js';

export const stayDatesSchema = z
    .object({
        checkIn: z.iso.date(),
        checkOut: z.iso.date(),
    })
    .superRefine((query, context) => {
        if (
            !z.iso.date().safeParse(query.checkIn).success ||
            !z.iso.date().safeParse(query.checkOut).success
        )
            return;
        const nights =
            (toCalendarDate(query.checkOut).getTime() - toCalendarDate(query.checkIn).getTime()) /
            DAY_IN_MILLISECONDS;
        if (nights < 1 || nights > 30) {
            context.addIssue({
                code: 'custom',
                path: ['checkOut'],
                message: 'Choose a stay from 1 to 30 nights.',
            });
        }
    });
