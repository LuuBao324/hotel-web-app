export type NotificationErrorCode =
    | 'GRANT_UNAVAILABLE'
    | 'MESSAGE_DATA_INVALID'
    | 'LOCAL_DELIVERY_FAILED'
    | 'LOCAL_MESSAGE_CONFLICT'
    | 'PROCESSING_FAILED'
    | 'ATTEMPTS_EXHAUSTED'
    | 'RESEND_UNAVAILABLE'
    | 'RESEND_REJECTED'
    | 'PROVIDER_REVIEW_REQUIRED'
    | 'PROVIDER_CONFIG_CHANGED'
    | 'LEASE_LOST';

export class NotificationFailure extends Error {
    readonly code: NotificationErrorCode;
    readonly retryable: boolean;
    constructor(code: NotificationErrorCode, retryable = true) {
        super('Notification processing failed.');
        this.code = code;
        this.retryable = retryable;
    }
}
