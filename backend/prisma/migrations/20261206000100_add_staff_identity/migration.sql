BEGIN;

-- CreateEnum
CREATE TYPE "staff_role" AS ENUM ('ADMIN', 'RECEPTIONIST');

-- AlterTable
ALTER TABLE "booking_events" ADD COLUMN     "staff_user_id" UUID;

-- CreateTable
CREATE TABLE "staff_users" (
    "id" UUID NOT NULL,
    "normalized_email" VARCHAR(254) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "staff_role" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_sessions" (
    "id" UUID NOT NULL,
    "staff_user_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "family_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "replacement_session_id" UUID,

    CONSTRAINT "refresh_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_rate_limits" (
    "key" VARCHAR(64) NOT NULL,
    "attempts" INTEGER NOT NULL,
    "window_start" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "auth_rate_limits_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_users_normalized_email_key" ON "staff_users"("normalized_email");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_sessions_token_hash_key" ON "refresh_sessions"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_sessions_replacement_session_id_key" ON "refresh_sessions"("replacement_session_id");

-- CreateIndex
CREATE INDEX "refresh_sessions_family_idx" ON "refresh_sessions"("family_id");

-- CreateIndex
CREATE INDEX "refresh_sessions_staff_idx" ON "refresh_sessions"("staff_user_id");

-- CreateIndex
CREATE INDEX "refresh_sessions_expiry_idx" ON "refresh_sessions"("expires_at");

-- CreateIndex
CREATE INDEX "auth_rate_limits_window_idx" ON "auth_rate_limits"("window_start");

-- CreateIndex
CREATE INDEX "booking_events_staff_user_idx" ON "booking_events"("staff_user_id");

-- AddForeignKey
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_staff_user_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_sessions" ADD CONSTRAINT "refresh_sessions_staff_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_sessions" ADD CONSTRAINT "refresh_sessions_replacement_fkey" FOREIGN KEY ("replacement_session_id") REFERENCES "refresh_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "staff_users"
    ADD CONSTRAINT "staff_users_email_check" CHECK (normalized_email = lower(btrim(normalized_email)) AND length(normalized_email) > 0),
    ADD CONSTRAINT "staff_users_password_check" CHECK (password_hash LIKE '$argon2id$%');

ALTER TABLE "refresh_sessions"
    ADD CONSTRAINT "refresh_sessions_hash_check" CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    ADD CONSTRAINT "refresh_sessions_expiry_check" CHECK (expires_at > created_at),
    ADD CONSTRAINT "refresh_sessions_consumption_check" CHECK ((consumed_at IS NULL) = (replacement_session_id IS NULL)),
    ADD CONSTRAINT "refresh_sessions_replacement_check" CHECK (replacement_session_id IS NULL OR replacement_session_id <> id);

ALTER TABLE "auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_attempts_check" CHECK (attempts > 0);

COMMIT;
