export const bookingStatuses = [
    'PENDING_PAYMENT',
    'CONFIRMED',
    'CANCELLED',
    'CHECKED_IN',
    'CHECKED_OUT',
    'NO_SHOW',
] as const;
export type BookingStatus = (typeof bookingStatuses)[number];
export function isBookingStatus(value: unknown): value is BookingStatus {
    return bookingStatuses.some((status) => status === value);
}
export function bookingStatusLabel(status: BookingStatus): string {
    const labels: Record<BookingStatus, string> = {
        PENDING_PAYMENT: 'Awaiting payment',
        CONFIRMED: 'Confirmed',
        CANCELLED: 'Cancelled',
        CHECKED_IN: 'Checked in',
        CHECKED_OUT: 'Checked out',
        NO_SHOW: 'No-show',
    };
    return labels[status];
}
