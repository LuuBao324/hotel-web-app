ALTER TYPE "booking_status" ADD VALUE 'CHECKED_IN';
ALTER TYPE "booking_status" ADD VALUE 'CHECKED_OUT';
ALTER TYPE "booking_status" ADD VALUE 'NO_SHOW';
ALTER TYPE "booking_event_type" ADD VALUE 'ROOM_ASSIGNED';
ALTER TYPE "booking_event_type" ADD VALUE 'ROOM_UNASSIGNED';
ALTER TYPE "booking_event_type" ADD VALUE 'CHECKED_IN';
ALTER TYPE "booking_event_type" ADD VALUE 'CHECKED_OUT';
ALTER TYPE "booking_event_type" ADD VALUE 'NO_SHOW';

BEGIN;
ALTER TABLE "bookings"
    ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "checked_in_at" TIMESTAMPTZ(3),
    ADD COLUMN "checked_out_at" TIMESTAMPTZ(3),
    ADD COLUMN "no_show_at" TIMESTAMPTZ(3),
    ADD COLUMN "assigned_room_id" INTEGER,
    ADD CONSTRAINT "bookings_assigned_room_id_fkey" FOREIGN KEY ("assigned_room_id") REFERENCES "physical_rooms"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    ADD CONSTRAINT "bookings_version_positive" CHECK ("version" > 0);
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_cancellation_state_valid";
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cancellation_state_valid" CHECK (
    ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL AND "cancelled_at" >= "created_at")
    OR ("status" <> 'CANCELLED' AND "cancelled_at" IS NULL)
);
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_stay_state_valid" CHECK (
    ("status" IN ('CONFIRMED', 'CANCELLED') AND "checked_in_at" IS NULL AND "checked_out_at" IS NULL AND "no_show_at" IS NULL)
    OR ("status" = 'CHECKED_IN' AND "checked_in_at" IS NOT NULL AND "assigned_room_id" IS NOT NULL AND "checked_out_at" IS NULL AND "no_show_at" IS NULL)
    OR ("status" = 'CHECKED_OUT' AND "checked_in_at" IS NOT NULL AND "checked_out_at" >= "checked_in_at" AND "checked_out_at" IS NOT NULL AND "no_show_at" IS NULL)
    OR ("status" = 'NO_SHOW' AND "no_show_at" IS NOT NULL AND "checked_in_at" IS NULL AND "checked_out_at" IS NULL)
);
CREATE INDEX "bookings_assigned_room_id_status_idx" ON "bookings"("assigned_room_id", "status");

ALTER TABLE "booking_events" ADD COLUMN "operation_id" UUID, ADD COLUMN "request_digest" VARCHAR(64), ADD COLUMN "result" JSONB;
CREATE UNIQUE INDEX "booking_events_operation_id_key" ON "booking_events"("operation_id");
ALTER TABLE "booking_events" DROP CONSTRAINT "booking_events_transition_valid";
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_transition_valid" CHECK (
    ("event_type" = 'CREATED' AND "previous_status" IS NULL AND "new_status" = 'CONFIRMED')
    OR ("event_type" = 'CANCELLED' AND "previous_status" = 'CONFIRMED' AND "previous_status" IS NOT NULL AND "new_status" = 'CANCELLED')
    OR ("event_type" IN ('ROOM_ASSIGNED', 'ROOM_UNASSIGNED') AND "previous_status" IS NOT NULL AND "previous_status" IN ('CONFIRMED', 'CHECKED_IN') AND "previous_status" = "new_status")
    OR ("event_type" = 'CHECKED_IN' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CHECKED_IN')
    OR ("event_type" = 'CHECKED_OUT' AND "previous_status" IS NOT NULL AND "previous_status" = 'CHECKED_IN' AND "new_status" = 'CHECKED_OUT')
    OR ("event_type" = 'NO_SHOW' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'NO_SHOW')
);
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_operation_valid" CHECK (
    ("operation_id" IS NULL AND "request_digest" IS NULL AND "result" IS NULL)
    OR ("operation_id" IS NOT NULL AND "request_digest" IS NOT NULL AND "request_digest" ~ '^[0-9a-f]{64}$' AND "result" IS NOT NULL AND jsonb_typeof("result") = 'object')
);

CREATE TABLE "booking_room_nights" (
    "id" UUID NOT NULL PRIMARY KEY,
    "booking_id" UUID NOT NULL,
    "stay_date" DATE NOT NULL,
    "physical_room_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_at" TIMESTAMPTZ(3),
    CONSTRAINT "booking_room_nights_booking_id_stay_date_fkey" FOREIGN KEY ("booking_id", "stay_date") REFERENCES "booking_nights"("booking_id", "stay_date") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "booking_room_nights_physical_room_id_fkey" FOREIGN KEY ("physical_room_id") REFERENCES "physical_rooms"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "booking_room_nights_booking_id_stay_date_idx" ON "booking_room_nights"("booking_id", "stay_date");
-- Partial indexes are managed in SQL, like the existing active inventory index.
CREATE UNIQUE INDEX "booking_room_nights_active_room_key" ON "booking_room_nights"("physical_room_id", "stay_date") WHERE "released_at" IS NULL;
CREATE UNIQUE INDEX "booking_room_nights_active_booking_key" ON "booking_room_nights"("booking_id", "stay_date") WHERE "released_at" IS NULL;
COMMIT;
