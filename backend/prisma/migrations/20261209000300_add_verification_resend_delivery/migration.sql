BEGIN;
ALTER TABLE booking_verification_deliveries
    ADD COLUMN delivery_channel notification_channel NOT NULL DEFAULT 'LOCAL',
    ADD COLUMN delivery_started_at TIMESTAMPTZ(3),
    ADD COLUMN request_digest VARCHAR(64),
    ADD COLUMN provider_message_id UUID;
ALTER TABLE booking_verification_deliveries DROP CONSTRAINT booking_verification_error_check;
ALTER TABLE booking_verification_deliveries ADD CONSTRAINT booking_verification_error_check CHECK (
    last_error_code IS NULL OR last_error_code IN (
        'ATTEMPTS_EXHAUSTED', 'KEY_CHANGED', 'GRANT_UNAVAILABLE', 'LOCAL_DELIVERY_FAILED',
        'LOCAL_MESSAGE_CONFLICT', 'PROCESSING_FAILED', 'RESEND_UNAVAILABLE', 'RESEND_REJECTED',
        'PROVIDER_REVIEW_REQUIRED', 'PROVIDER_CONFIG_CHANGED', 'LEASE_LOST'
    )
);
ALTER TABLE booking_verification_deliveries ADD CONSTRAINT booking_verification_provider_check CHECK (
    (delivery_started_at IS NULL) = (request_digest IS NULL)
    AND (request_digest IS NULL OR request_digest ~ '^[0-9a-f]{64}$')
    AND (provider_message_id IS NULL OR delivery_started_at IS NOT NULL)
    AND (delivery_channel = 'RESEND' OR delivery_started_at IS NULL)
);
DROP INDEX booking_verification_deliveries_pending_idx;
CREATE INDEX booking_verification_deliveries_pending_idx
    ON booking_verification_deliveries(delivery_channel, available_at, grant_id)
    WHERE processed_at IS NULL AND failed_at IS NULL;
COMMIT;
