import { createHash, createHmac } from 'node:crypto';

export function hashBookingCredential(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

export function bookingViewToken(secret: string, bookingId: string): string {
    return createHmac('sha256', secret)
        .update('booking-view-v1:' + bookingId)
        .digest('base64url');
}
