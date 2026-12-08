BEGIN;
CREATE TYPE notification_channel AS ENUM ('LOCAL', 'RESEND');
ALTER TABLE outbox_events
    ADD COLUMN delivery_channel notification_channel NOT NULL DEFAULT 'LOCAL',
    ADD COLUMN delivery_started_at TIMESTAMPTZ(3),
    ADD COLUMN request_digest VARCHAR(64),
    ADD COLUMN provider_message_id UUID;
ALTER TABLE outbox_events DROP CONSTRAINT outbox_events_error_check;
ALTER TABLE outbox_events ADD CONSTRAINT outbox_events_error_check CHECK (
    last_error_code IS NULL OR last_error_code IN (
        'MESSAGE_DATA_INVALID', 'LOCAL_DELIVERY_FAILED', 'LOCAL_MESSAGE_CONFLICT',
        'PROCESSING_FAILED', 'ATTEMPTS_EXHAUSTED', 'RESEND_UNAVAILABLE', 'RESEND_REJECTED',
        'PROVIDER_REVIEW_REQUIRED', 'PROVIDER_CONFIG_CHANGED', 'LEASE_LOST'
    )
);
ALTER TABLE outbox_events ADD CONSTRAINT outbox_events_delivery_check CHECK (
    (delivery_started_at IS NULL) = (request_digest IS NULL)
    AND (request_digest IS NULL OR request_digest ~ '^[0-9a-f]{64}$')
    AND (provider_message_id IS NULL OR delivery_started_at IS NOT NULL)
    AND (delivery_channel = 'RESEND' OR (delivery_started_at IS NULL AND provider_message_id IS NULL))
);
DROP INDEX outbox_events_pending_idx;
CREATE INDEX outbox_events_pending_idx ON outbox_events (delivery_channel, available_at, id)
    WHERE processed_at IS NULL AND failed_at IS NULL;
COMMIT;
