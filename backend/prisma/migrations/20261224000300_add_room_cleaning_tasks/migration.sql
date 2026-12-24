CREATE TABLE room_cleaning_tasks (
    id UUID PRIMARY KEY,
    physical_room_id INTEGER NOT NULL REFERENCES physical_rooms(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    booking_room_id UUID NOT NULL UNIQUE REFERENCES booking_rooms(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_at TIMESTAMPTZ(3),
    claimed_by_id UUID REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    completed_at TIMESTAMPTZ(3),
    completed_by_id UUID REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT room_cleaning_claim_check CHECK ((claimed_at IS NULL) = (claimed_by_id IS NULL)),
    CONSTRAINT room_cleaning_completion_check CHECK (
        (completed_at IS NULL) = (completed_by_id IS NULL)
        AND (completed_at IS NULL OR claimed_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX room_cleaning_one_open_per_room_idx
ON room_cleaning_tasks (physical_room_id) WHERE completed_at IS NULL;
