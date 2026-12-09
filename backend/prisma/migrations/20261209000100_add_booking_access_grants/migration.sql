BEGIN;

CREATE TYPE "booking_access_kind" AS ENUM ('VERIFICATION', 'MANAGEMENT');

CREATE TABLE "booking_access_grants" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "kind" "booking_access_kind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    CONSTRAINT "booking_access_grants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "booking_access_grants_booking_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "booking_access_grants_hash_check" CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "booking_access_grants_expiry_check" CHECK (expires_at > created_at),
    CONSTRAINT "booking_access_grants_consumption_check" CHECK (consumed_at IS NULL OR (kind = 'VERIFICATION' AND consumed_at >= created_at AND consumed_at < expires_at)),
    CONSTRAINT "booking_access_grants_revocation_check" CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE UNIQUE INDEX "booking_access_grants_token_hash_key" ON "booking_access_grants"("token_hash");
CREATE INDEX "booking_access_grants_booking_kind_idx" ON "booking_access_grants"("booking_id", "kind");
CREATE INDEX "booking_access_grants_expiry_idx" ON "booking_access_grants"("expires_at");
-- Retain historical/expired rows, while permitting only one pending grant per booking and purpose.
CREATE UNIQUE INDEX "booking_access_grants_active_kind_key" ON "booking_access_grants"("booking_id", "kind")
    WHERE consumed_at IS NULL AND revoked_at IS NULL;

COMMIT;
