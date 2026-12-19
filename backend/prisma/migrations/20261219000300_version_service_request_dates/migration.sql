ALTER TABLE booking_service_requests
    ADD COLUMN original_service_date DATE,
    ADD COLUMN schedule_version INTEGER NOT NULL DEFAULT 1,
    ADD CONSTRAINT booking_service_request_schedule_version_check CHECK (
        (schedule_version = 1 AND original_service_date IS NULL) OR
        (schedule_version > 1 AND original_service_date IS NOT NULL)
    );
