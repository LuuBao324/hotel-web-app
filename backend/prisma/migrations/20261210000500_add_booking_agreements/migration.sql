ALTER TYPE "booking_event_type" ADD VALUE 'STAY_CHANGED';
BEGIN;
CREATE TABLE "booking_agreements" (
    "id" UUID NOT NULL PRIMARY KEY,
    "booking_id" UUID NOT NULL,
    "version" INTEGER NOT NULL CHECK ("version" > 0),
    "snapshot" JSONB NOT NULL CHECK (jsonb_typeof("snapshot") = 'object'),
    "staff_user_id" UUID,
    "reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "booking_agreements_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "booking_agreements_staff_user_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "booking_agreements_booking_id_version_key" ON "booking_agreements"("booking_id", "version");
CREATE UNIQUE INDEX "booking_agreements_id_booking_id_key" ON "booking_agreements"("id", "booking_id");
CREATE INDEX "booking_agreements_staff_user_id_idx" ON "booking_agreements"("staff_user_id");
ALTER TABLE "outbox_events" ADD COLUMN "agreement_id" UUID,
    ADD CONSTRAINT "outbox_events_agreement_id_booking_id_fkey" FOREIGN KEY ("agreement_id", "booking_id") REFERENCES "booking_agreements"("id", "booking_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX "outbox_events_agreement_id_idx" ON "outbox_events"("agreement_id");
-- Accepted snapshots are append-only. Explicit retention may delete unreferenced rows;
-- normal application code never edits or deletes an agreement.
CREATE FUNCTION protect_booking_agreement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Accepted booking agreements cannot be updated'; END;
$$;
CREATE TRIGGER booking_agreements_immutable BEFORE UPDATE ON "booking_agreements"
    FOR EACH ROW EXECUTE FUNCTION protect_booking_agreement();
ALTER TABLE "booking_events" DROP CONSTRAINT "booking_events_transition_valid";
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_transition_valid" CHECK (
    ("event_type" = 'CREATED' AND "previous_status" IS NULL AND "new_status" = 'CONFIRMED')
    OR ("event_type" = 'CANCELLED' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CANCELLED')
    OR ("event_type" IN ('ROOM_ASSIGNED', 'ROOM_UNASSIGNED') AND "previous_status" IS NOT NULL AND "previous_status" IN ('CONFIRMED', 'CHECKED_IN') AND "previous_status" = "new_status")
    OR ("event_type" = 'CHECKED_IN' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CHECKED_IN')
    OR ("event_type" = 'CHECKED_OUT' AND "previous_status" IS NOT NULL AND "previous_status" = 'CHECKED_IN' AND "new_status" = 'CHECKED_OUT')
    OR ("event_type" = 'NO_SHOW' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'NO_SHOW')
    OR ("event_type" = 'STAY_CHANGED' AND "previous_status" IS NOT NULL AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CONFIRMED')
);
COMMIT;
