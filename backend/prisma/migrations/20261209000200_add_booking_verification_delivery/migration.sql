BEGIN;
CREATE TABLE booking_verification_deliveries (
    grant_id UUID PRIMARY KEY,
    available_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    lease_token UUID,
    lease_expires_at TIMESTAMPTZ(3),
    processed_at TIMESTAMPTZ(3),
    failed_at TIMESTAMPTZ(3),
    last_error_code VARCHAR(32),
    CONSTRAINT booking_verification_deliveries_grant_fkey FOREIGN KEY (grant_id) REFERENCES booking_access_grants(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT booking_verification_attempts_check CHECK (attempt_count BETWEEN 0 AND 5),
    CONSTRAINT booking_verification_lease_check CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
    CONSTRAINT booking_verification_terminal_check CHECK (processed_at IS NULL OR failed_at IS NULL),
    CONSTRAINT booking_verification_completion_check CHECK ((processed_at IS NULL AND failed_at IS NULL) OR lease_token IS NULL),
    CONSTRAINT booking_verification_error_check CHECK (last_error_code IS NULL OR last_error_code IN ('ATTEMPTS_EXHAUSTED', 'KEY_CHANGED', 'GRANT_UNAVAILABLE', 'LOCAL_DELIVERY_FAILED', 'LOCAL_MESSAGE_CONFLICT', 'PROCESSING_FAILED'))
);
CREATE INDEX booking_verification_deliveries_pending_idx ON booking_verification_deliveries(available_at, grant_id)
    WHERE processed_at IS NULL AND failed_at IS NULL;
COMMIT;
