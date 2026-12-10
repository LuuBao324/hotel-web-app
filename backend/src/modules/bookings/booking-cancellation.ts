import type { BookingStatus } from '../../generated/prisma/client.js';

export function cancellationDecision(
    status: BookingStatus,
    deadline: Date,
    now: Date,
): {
    canCancel: boolean;
    unavailableReason: 'ALREADY_CANCELLED' | 'DEADLINE_PASSED' | 'NOT_CONFIRMED' | null;
} {
    if (status === 'CANCELLED') return { canCancel: false, unavailableReason: 'ALREADY_CANCELLED' };
    if (status !== 'CONFIRMED') return { canCancel: false, unavailableReason: 'NOT_CONFIRMED' };
    if (now.getTime() >= deadline.getTime())
        return { canCancel: false, unavailableReason: 'DEADLINE_PASSED' };
    return { canCancel: true, unavailableReason: null };
}
