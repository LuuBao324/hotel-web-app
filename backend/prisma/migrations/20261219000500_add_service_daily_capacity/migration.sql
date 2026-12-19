ALTER TABLE hotel_services
    ADD COLUMN daily_capacity INTEGER,
    ADD CONSTRAINT hotel_services_daily_capacity_range
        CHECK (daily_capacity BETWEEN 1 AND 10000);

CREATE INDEX booking_service_requests_service_id_service_date_idx
    ON booking_service_requests (service_id, service_date);
