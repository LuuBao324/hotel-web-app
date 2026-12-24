CREATE TYPE "HousekeepingStatus" AS ENUM ('UNKNOWN', 'DIRTY', 'CLEANING', 'READY');

ALTER TABLE physical_rooms
ADD COLUMN housekeeping_status "HousekeepingStatus" NOT NULL DEFAULT 'UNKNOWN';
