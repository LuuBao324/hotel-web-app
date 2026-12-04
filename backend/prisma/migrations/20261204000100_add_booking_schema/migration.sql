BEGIN;

-- CreateEnum
CREATE TYPE "booking_status" AS ENUM ('CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "booking_event_type" AS ENUM ('CREATED', 'CANCELLED');

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "reference" VARCHAR(32) NOT NULL,
    "room_type_id" INTEGER NOT NULL,
    "check_in" DATE NOT NULL,
    "check_out" DATE NOT NULL,
    "guests" INTEGER NOT NULL,
    "guest_name" VARCHAR(120) NOT NULL,
    "guest_email" VARCHAR(254) NOT NULL,
    "guest_phone" VARCHAR(32) NOT NULL,
    "status" "booking_status" NOT NULL DEFAULT 'CONFIRMED',
    "room_name_snapshot" VARCHAR(120) NOT NULL,
    "room_subtotal_vnd" BIGINT NOT NULL,
    "total_vnd" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'VND',
    "policy_snapshot" JSONB NOT NULL,
    "cancellation_deadline_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "cancelled_at" TIMESTAMPTZ(3),

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_nights" (
    "booking_id" UUID NOT NULL,
    "stay_date" DATE NOT NULL,
    "room_type_id" INTEGER NOT NULL,
    "price_vnd" INTEGER NOT NULL,
    "released_at" TIMESTAMPTZ(3),

    CONSTRAINT "booking_nights_pkey" PRIMARY KEY ("booking_id","stay_date")
);

-- CreateTable
CREATE TABLE "booking_events" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "event_type" "booking_event_type" NOT NULL,
    "previous_status" "booking_status",
    "new_status" "booking_status" NOT NULL,
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bookings_reference_key" ON "bookings"("reference");

-- CreateIndex
CREATE INDEX "bookings_room_type_idx" ON "bookings"("room_type_id");

-- CreateIndex
CREATE INDEX "bookings_arrivals_idx" ON "bookings"("status", "check_in", "id");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_id_room_type_key" ON "bookings"("id", "room_type_id");

-- CreateIndex
CREATE INDEX "booking_events_history_idx" ON "booking_events"("booking_id", "created_at", "id");

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_room_type_fkey" FOREIGN KEY ("room_type_id") REFERENCES "room_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_nights" ADD CONSTRAINT "booking_nights_booking_fkey" FOREIGN KEY ("booking_id", "room_type_id") REFERENCES "bookings"("id", "room_type_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_nights" ADD CONSTRAINT "booking_nights_inventory_fkey" FOREIGN KEY ("room_type_id", "stay_date") REFERENCES "room_inventory_days"("room_type_id", "stay_date") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level business invariants remain enforced even outside Prisma.
ALTER TABLE "bookings"
    ADD CONSTRAINT "bookings_stay_length_valid"
        CHECK ("check_out" > "check_in" AND "check_out" - "check_in" <= 30),
    ADD CONSTRAINT "bookings_guests_positive" CHECK ("guests" > 0),
    ADD CONSTRAINT "bookings_amounts_valid"
        CHECK ("room_subtotal_vnd" >= 0 AND "total_vnd" >= 0 AND "total_vnd" = "room_subtotal_vnd"),
    ADD CONSTRAINT "bookings_currency_vnd" CHECK ("currency" = 'VND'),
    ADD CONSTRAINT "bookings_contact_not_blank"
        CHECK (length(btrim("guest_name")) > 0
            AND length(btrim("guest_email")) > 0
            AND length(btrim("guest_phone")) > 0),
    ADD CONSTRAINT "bookings_room_snapshot_not_blank" CHECK (length(btrim("room_name_snapshot")) > 0),
    ADD CONSTRAINT "bookings_reference_not_blank" CHECK (length(btrim("reference")) > 0),
    ADD CONSTRAINT "bookings_policy_version_valid"
        CHECK (jsonb_typeof("policy_snapshot") = 'object'
            AND "policy_snapshot" ? 'version'
            AND jsonb_typeof("policy_snapshot" -> 'version') = 'string'
            AND length(btrim("policy_snapshot" ->> 'version')) > 0),
    ADD CONSTRAINT "bookings_cancellation_state_valid"
        CHECK (("status" = 'CONFIRMED' AND "cancelled_at" IS NULL)
            OR ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL
                AND "cancelled_at" >= "created_at"));

ALTER TABLE "booking_nights"
    ADD CONSTRAINT "booking_nights_price_nonnegative" CHECK ("price_vnd" >= 0);

ALTER TABLE "booking_events"
    ADD CONSTRAINT "booking_events_transition_valid"
        CHECK (("event_type" = 'CREATED' AND "previous_status" IS NULL AND "new_status" = 'CONFIRMED')
            OR ("event_type" = 'CANCELLED' AND "previous_status" IS NOT NULL
                AND "previous_status" = 'CONFIRMED' AND "new_status" = 'CANCELLED'));

-- Managed in SQL: partial-index representation currently requires a Prisma preview feature.
CREATE INDEX "booking_nights_active_inventory_idx"
    ON "booking_nights"("room_type_id", "stay_date")
    WHERE "released_at" IS NULL;

COMMIT;
