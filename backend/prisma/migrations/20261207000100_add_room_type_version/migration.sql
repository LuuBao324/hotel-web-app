BEGIN;
ALTER TABLE room_types ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE room_types ADD CONSTRAINT room_types_version_check CHECK (version > 0);
COMMIT;
