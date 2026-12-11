BEGIN;
CREATE TYPE payment_kind AS ENUM ('COLLECTION', 'REFUND');
CREATE TYPE payment_method AS ENUM ('CASH', 'BANK_TRANSFER');

CREATE TABLE booking_payments (
    id UUID PRIMARY KEY,
    booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    staff_user_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    kind payment_kind NOT NULL,
    method payment_method NOT NULL,
    amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
    external_reference VARCHAR(100),
    note VARCHAR(300) NOT NULL CHECK (length(btrim(note)) > 0),
    operation_id UUID NOT NULL UNIQUE,
    request_digest VARCHAR(64) NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
    result JSONB NOT NULL,
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT payment_transfer_reference CHECK (method <> 'BANK_TRANSFER' OR length(btrim(external_reference)) > 0 AND external_reference IS NOT NULL)
);
CREATE INDEX booking_payments_booking_id_created_at_id_idx ON booking_payments(booking_id, created_at, id);
CREATE INDEX booking_payments_staff_user_id_idx ON booking_payments(staff_user_id);

CREATE FUNCTION reject_payment_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Payment entries are immutable' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER booking_payments_immutable BEFORE UPDATE OR DELETE ON booking_payments
    FOR EACH ROW EXECUTE FUNCTION reject_payment_history_change();

CREATE TYPE payment_attempt_status AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED');
CREATE TABLE payment_attempts (
    id UUID PRIMARY KEY,
    booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    operation_id UUID NOT NULL UNIQUE,
    request_digest VARCHAR(64) NOT NULL,
    amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
    merchant_code VARCHAR(32) NOT NULL,
    status payment_attempt_status NOT NULL DEFAULT 'PENDING',
    created_at TIMESTAMPTZ(3) NOT NULL,
    expires_at TIMESTAMPTZ(3) NOT NULL CHECK (expires_at > created_at),
    payment_url TEXT NOT NULL,
    provider_transaction_id VARCHAR(15) UNIQUE,
    response_code VARCHAR(2),
    callback_digest VARCHAR(64),
    requires_review BOOLEAN NOT NULL DEFAULT FALSE,
    resolved_at TIMESTAMPTZ(3)
);
CREATE INDEX payment_attempts_booking_id_created_at_id_idx ON payment_attempts(booking_id, created_at, id);
CREATE UNIQUE INDEX payment_attempts_one_pending_per_booking ON payment_attempts(booking_id) WHERE status = 'PENDING';
COMMIT;
