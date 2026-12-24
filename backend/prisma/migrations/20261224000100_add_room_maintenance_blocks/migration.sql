CREATE TABLE room_maintenance_blocks (
    id UUID PRIMARY KEY,
    physical_room_id INTEGER NOT NULL REFERENCES physical_rooms(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    reason VARCHAR(200) NOT NULL,
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_by_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    cancelled_at TIMESTAMPTZ(3),
    cancelled_by_id UUID REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT room_maintenance_dates_check CHECK (start_date < end_date),
    CONSTRAINT room_maintenance_cancellation_check CHECK ((cancelled_at IS NULL) = (cancelled_by_id IS NULL))
);

CREATE INDEX room_maintenance_room_dates_idx
ON room_maintenance_blocks (physical_room_id, start_date, end_date);
