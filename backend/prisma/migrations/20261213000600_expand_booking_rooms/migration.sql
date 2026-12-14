BEGIN;

-- Block concurrent booking writes until the backfill and trigger are both visible.
LOCK TABLE bookings IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE booking_rooms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE ON UPDATE RESTRICT,
    position SMALLINT NOT NULL CHECK (position BETWEEN 1 AND 4),
    room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    room_name_snapshot VARCHAR(120) NOT NULL,
    status booking_status NOT NULL,
    assigned_room_id INTEGER REFERENCES physical_rooms(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    checked_in_at TIMESTAMPTZ(3),
    checked_out_at TIMESTAMPTZ(3),
    no_show_at TIMESTAMPTZ(3)
);
CREATE UNIQUE INDEX booking_rooms_booking_id_position_key ON booking_rooms(booking_id, position);
CREATE INDEX booking_rooms_room_type_id_idx ON booking_rooms(room_type_id);
CREATE INDEX booking_rooms_assigned_room_id_status_idx ON booking_rooms(assigned_room_id, status);

INSERT INTO booking_rooms (
    booking_id, position, room_type_id, room_name_snapshot, status,
    assigned_room_id, checked_in_at, checked_out_at, no_show_at
)
SELECT id, 1, room_type_id, room_name_snapshot, status,
    assigned_room_id, checked_in_at, checked_out_at, no_show_at
FROM bookings;

-- The current writer still owns single-room state. Remove this trigger when
-- writes switch to individual booking rooms.
CREATE FUNCTION sync_legacy_booking_room() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO booking_rooms (
        booking_id, position, room_type_id, room_name_snapshot, status,
        assigned_room_id, checked_in_at, checked_out_at, no_show_at
    )
    VALUES (
        NEW.id, 1, NEW.room_type_id, NEW.room_name_snapshot, NEW.status,
        NEW.assigned_room_id, NEW.checked_in_at, NEW.checked_out_at, NEW.no_show_at
    )
    ON CONFLICT (booking_id, position) DO UPDATE SET
        room_type_id = EXCLUDED.room_type_id,
        room_name_snapshot = EXCLUDED.room_name_snapshot,
        status = EXCLUDED.status,
        assigned_room_id = EXCLUDED.assigned_room_id,
        checked_in_at = EXCLUDED.checked_in_at,
        checked_out_at = EXCLUDED.checked_out_at,
        no_show_at = EXCLUDED.no_show_at;
    RETURN NEW;
END;
$$;

CREATE TRIGGER bookings_sync_legacy_booking_room
AFTER INSERT OR UPDATE OF room_type_id, room_name_snapshot, status, assigned_room_id,
    checked_in_at, checked_out_at, no_show_at ON bookings
FOR EACH ROW EXECUTE FUNCTION sync_legacy_booking_room();

COMMIT;
