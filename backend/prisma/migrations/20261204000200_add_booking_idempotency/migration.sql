BEGIN;

CREATE TABLE "idempotency_requests" (
    "id" UUID NOT NULL,
    "operation" VARCHAR(32) NOT NULL,
    "idempotency_key" VARCHAR(36) NOT NULL,
    "request_digest" VARCHAR(64) NOT NULL,
    "booking_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    CONSTRAINT "idempotency_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "idempotency_requests_booking_fkey" FOREIGN KEY ("booking_id")
        REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "idempotency_requests_digest_valid" CHECK ("request_digest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "idempotency_requests_completion_valid"
        CHECK (("booking_id" IS NULL AND "completed_at" IS NULL)
            OR ("booking_id" IS NOT NULL AND "completed_at" IS NOT NULL))
);

CREATE UNIQUE INDEX "idempotency_requests_operation_key"
    ON "idempotency_requests"("operation", "idempotency_key");
CREATE UNIQUE INDEX "idempotency_requests_booking_id_key"
    ON "idempotency_requests"("booking_id");

COMMIT;
