BEGIN;

ALTER TABLE "booking_events" DROP CONSTRAINT "booking_events_transition_valid";
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_transition_valid" CHECK (
    ("event_type" = 'CREATED' AND "previous_status" IS NULL AND "new_status" = 'CONFIRMED')
    OR ("event_type" = 'CANCELLED' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CANCELLED')
    OR ("event_type" IN ('ROOM_ASSIGNED', 'ROOM_UNASSIGNED') AND "previous_status" IS NOT NULL AND "previous_status" IN ('CONFIRMED', 'CHECKED_IN') AND "previous_status" = "new_status")
    OR ("event_type" = 'CHECKED_IN' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CHECKED_IN')
    OR ("event_type" = 'CHECKED_OUT' AND "previous_status" IS NOT NULL AND "previous_status" = 'CHECKED_IN' AND "new_status" = 'CHECKED_OUT')
    OR ("event_type" = 'NO_SHOW' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'NO_SHOW')
    OR ("event_type" = 'STAY_CHANGED' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CONFIRMED')
    OR ("event_type" = 'OWNER_LINKED' AND "previous_status" IS NOT NULL AND "previous_status" = "new_status")
    OR ("event_type" = 'BOOKING_ROOM_UPDATED' AND (
        ("previous_status" IN ('CONFIRMED', 'CHECKED_IN') AND "previous_status" = "new_status")
        OR ("previous_status" = 'CONFIRMED' AND "new_status" = 'CHECKED_IN')
        OR ("previous_status" = 'CHECKED_IN' AND "new_status" = 'CHECKED_OUT')
    ))
);

CREATE OR REPLACE FUNCTION sync_legacy_booking_room() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND EXISTS (
        SELECT 1 FROM booking_rooms WHERE booking_id = NEW.id AND position > 1
    ) THEN
        RETURN NEW;
    END IF;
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

COMMIT;
