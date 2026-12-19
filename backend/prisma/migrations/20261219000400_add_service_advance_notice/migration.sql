ALTER TABLE hotel_services
    ADD COLUMN advance_notice_days INTEGER NOT NULL DEFAULT 0,
    ADD CONSTRAINT hotel_services_advance_notice_days_range
        CHECK (advance_notice_days BETWEEN 0 AND 365);
