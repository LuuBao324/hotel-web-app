BEGIN;

ALTER TABLE bookings ADD COLUMN hold_expires_at TIMESTAMPTZ(3);
ALTER TABLE payment_attempts ADD COLUMN is_checkout BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE bookings ADD CONSTRAINT bookings_payment_hold_valid CHECK (
    (status = 'PENDING_PAYMENT' AND payment_choice = 'ONLINE_SANDBOX' AND hold_expires_at IS NOT NULL)
    OR (status <> 'PENDING_PAYMENT' AND hold_expires_at IS NULL)
);

ALTER TABLE bookings DROP CONSTRAINT bookings_stay_state_valid;
ALTER TABLE bookings ADD CONSTRAINT bookings_stay_state_valid CHECK (
    (status IN ('CONFIRMED', 'CANCELLED', 'PENDING_PAYMENT') AND checked_in_at IS NULL AND checked_out_at IS NULL AND no_show_at IS NULL)
    OR (status = 'CHECKED_IN' AND checked_in_at IS NOT NULL AND assigned_room_id IS NOT NULL AND checked_out_at IS NULL AND no_show_at IS NULL)
    OR (status = 'CHECKED_OUT' AND checked_in_at IS NOT NULL AND checked_out_at >= checked_in_at AND checked_out_at IS NOT NULL AND no_show_at IS NULL)
    OR (status = 'NO_SHOW' AND no_show_at IS NOT NULL AND checked_in_at IS NULL AND checked_out_at IS NULL)
);

CREATE UNIQUE INDEX payment_attempts_one_checkout_per_booking
    ON payment_attempts (booking_id) WHERE is_checkout;

COMMIT;
