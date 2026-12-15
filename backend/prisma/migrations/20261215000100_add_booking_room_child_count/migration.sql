ALTER TABLE booking_rooms
    ADD COLUMN child_count SMALLINT,
    ADD CONSTRAINT booking_rooms_child_count_check CHECK (
        child_count IS NULL
        OR (guest_count IS NOT NULL AND child_count >= 0 AND child_count < guest_count)
    );
