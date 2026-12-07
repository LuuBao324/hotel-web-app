export type NotificationErrorCode =
    | 'MESSAGE_DATA_INVALID'
    | 'LOCAL_DELIVERY_FAILED'
    | 'LOCAL_MESSAGE_CONFLICT'
    | 'PROCESSING_FAILED'
    | 'ATTEMPTS_EXHAUSTED';

export class NotificationFailure extends Error {
    readonly code: NotificationErrorCode;
    constructor(code: NotificationErrorCode) {
        super('Notification processing failed.');
        this.code = code;
    }
}
