BEGIN;
CREATE TYPE notification_event_type AS ENUM ('BOOKING_CONFIRMED', 'BOOKING_CANCELLED');
CREATE TABLE outbox_events (
    id UUID PRIMARY KEY,
    booking_id UUID NOT NULL,
    event_type notification_event_type NOT NULL,
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    available_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    lease_token UUID,
    lease_expires_at TIMESTAMPTZ(3),
    processed_at TIMESTAMPTZ(3),
    failed_at TIMESTAMPTZ(3),
    last_error_code VARCHAR(40),
    CONSTRAINT outbox_events_booking_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT outbox_events_logical_event_key UNIQUE (booking_id, event_type),
    CONSTRAINT outbox_events_attempt_check CHECK (attempt_count BETWEEN 0 AND 5),
    CONSTRAINT outbox_events_lease_check CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
    CONSTRAINT outbox_events_completion_check CHECK (
        NOT (processed_at IS NOT NULL AND failed_at IS NOT NULL)
        AND ((processed_at IS NULL AND failed_at IS NULL) OR lease_token IS NULL)
    ),
    CONSTRAINT outbox_events_error_check CHECK (last_error_code IS NULL OR last_error_code IN (
        'MESSAGE_DATA_INVALID', 'LOCAL_DELIVERY_FAILED', 'LOCAL_MESSAGE_CONFLICT', 'PROCESSING_FAILED', 'ATTEMPTS_EXHAUSTED'
    ))
);
CREATE INDEX outbox_events_pending_idx ON outbox_events (available_at, id)
    WHERE processed_at IS NULL AND failed_at IS NULL;
COMMIT;
