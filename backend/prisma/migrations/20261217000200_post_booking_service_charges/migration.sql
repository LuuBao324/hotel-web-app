ALTER TABLE booking_service_requests
    ADD COLUMN charged_at TIMESTAMPTZ(3),
    ADD COLUMN charged_by_id UUID REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT service_charge_requires_fulfillment CHECK (
        (charged_at IS NULL AND charged_by_id IS NULL) OR
        (charged_at IS NOT NULL AND charged_by_id IS NOT NULL AND status = 'FULFILLED' AND unit_price_vnd > 0)
    );
