import { z } from 'zod';
import { stayDatesSchema } from '../../shared/schemas/stay.js';
import { guestCountSchema } from '../../shared/schemas/guest-count.js';
import { getPropertyDate } from '../../shared/utils/stay-dates.js';

export const availabilityQuerySchema = stayDatesSchema
    .safeExtend({
        guests: guestCountSchema,
        rooms: z
            .string()
            .regex(/^[1-4]$/, 'Choose between 1 and 4 rooms.')
            .transform(Number)
            .optional(),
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
    });

export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;
