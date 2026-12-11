type ChangeListener = (conversationId: string) => void;
const listeners = new Set<ChangeListener>();

export function subscribeConversationChanges(listener: ChangeListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

// A hint is best effort; losing it must never turn a committed write into an error.
// HTTP cursor reconciliation recovers missed hints. This bus is process-local.
export function publishConversationChange(conversationId: string): void {
    for (const listener of listeners) {
        try {
            listener(conversationId);
        } catch {
            /* Reconcile on the next read. */
        }
    }
}
