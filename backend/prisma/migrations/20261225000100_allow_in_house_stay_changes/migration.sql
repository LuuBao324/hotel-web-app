BEGIN;

ALTER TABLE "booking_events" DROP CONSTRAINT "booking_events_transition_valid";
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_transition_valid" CHECK (
    ("event_type" = 'CREATED' AND "previous_status" IS NULL AND "new_status" = 'CONFIRMED')
    OR ("event_type" = 'CANCELLED' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CANCELLED')
    OR ("event_type" IN ('ROOM_ASSIGNED', 'ROOM_UNASSIGNED') AND "previous_status" IS NOT NULL AND "previous_status" IN ('CONFIRMED', 'CHECKED_IN') AND "previous_status" = "new_status")
    OR ("event_type" = 'CHECKED_IN' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CHECKED_IN')
    OR ("event_type" = 'CHECKED_OUT' AND "previous_status" IS NOT NULL AND "previous_status" = 'CHECKED_IN' AND "new_status" = 'CHECKED_OUT')
    OR ("event_type" = 'NO_SHOW' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'NO_SHOW')
    OR ("event_type" = 'STAY_CHANGED' AND "previous_status" IS NOT NULL AND "previous_status" IN ('CONFIRMED', 'CHECKED_IN') AND "new_status" = "previous_status")
    OR ("event_type" = 'OWNER_LINKED' AND "previous_status" IS NOT NULL AND "previous_status" = "new_status")
    OR ("event_type" = 'BOOKING_ROOM_UPDATED' AND (
        ("previous_status" IN ('CONFIRMED', 'CHECKED_IN') AND "previous_status" = "new_status")
        OR ("previous_status" = 'CONFIRMED' AND "new_status" = 'CHECKED_IN')
        OR ("previous_status" = 'CHECKED_IN' AND "new_status" = 'CHECKED_OUT')
    ))
);

COMMIT;
