export function cancellationDecision(
    status: 'CONFIRMED' | 'CANCELLED',
    deadline: Date,
    now: Date,
): { canCancel: boolean; unavailableReason: 'ALREADY_CANCELLED' | 'DEADLINE_PASSED' | null } {
    if (status === 'CANCELLED') return { canCancel: false, unavailableReason: 'ALREADY_CANCELLED' };
    if (now.getTime() >= deadline.getTime())
        return { canCancel: false, unavailableReason: 'DEADLINE_PASSED' };
    return { canCancel: true, unavailableReason: null };
}
