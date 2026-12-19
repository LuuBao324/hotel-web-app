ALTER TABLE booking_service_requests
    ADD COLUMN reversed_at TIMESTAMPTZ(3),
    ADD COLUMN reversed_by_id UUID REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN reversal_reason VARCHAR(300),
    ADD CONSTRAINT service_charge_requires_posting_to_reverse CHECK (
        (reversed_at IS NULL AND reversed_by_id IS NULL AND reversal_reason IS NULL) OR
        (reversed_at IS NOT NULL AND reversed_by_id IS NOT NULL AND reversal_reason IS NOT NULL
            AND length(btrim(reversal_reason)) > 0 AND charged_at IS NOT NULL AND reversed_at >= charged_at)
    );
