import { z } from 'zod';
import { guestCountSchema } from '../../shared/schemas/guest-count.js';
import {
    DAY_IN_MILLISECONDS,
    getPropertyDate,
    toCalendarDate,
} from '../../shared/utils/stay-dates.js';

export const availabilityQuerySchema = z
    .object({
        checkIn: z.iso.date(),
        checkOut: z.iso.date(),
        guests: guestCountSchema,
    })
    .superRefine((query, context) => {
        if (
            !z.iso.date().safeParse(query.checkIn).success ||
            !z.iso.date().safeParse(query.checkOut).success
        )
            return;

        if (query.checkIn < getPropertyDate()) {
            context.addIssue({
                code: 'custom',
                path: ['checkIn'],
                message: 'Check-in cannot be in the past in hotel local time.',
            });
        }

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

export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;
