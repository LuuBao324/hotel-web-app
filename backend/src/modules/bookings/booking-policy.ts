import type { BookingPolicy } from './bookings.service.js';
import { addCalendarDays } from '../../shared/utils/stay-dates.js';

export const bookingPolicy: BookingPolicy = {
    version: 'demo-flexible-v1',
    terms: 'Free cancellation before 18:00 (Asia/Ho_Chi_Minh) on the day before check-in',

    getCancellationDeadline(checkIn) {
        const previousDay = addCalendarDays(checkIn, -1);
        const cancellationDay = new Date(`${previousDay}T18:00:00+07:00`);
        return cancellationDay;
    },
};
