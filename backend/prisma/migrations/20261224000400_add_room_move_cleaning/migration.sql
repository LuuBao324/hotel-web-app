CREATE TYPE "RoomCleaningSource" AS ENUM ('CHECKOUT', 'ROOM_MOVE');

ALTER TABLE room_cleaning_tasks
    ADD COLUMN source "RoomCleaningSource" NOT NULL DEFAULT 'CHECKOUT',
    DROP CONSTRAINT room_cleaning_tasks_booking_room_id_key;

CREATE INDEX room_cleaning_tasks_booking_room_id_idx ON room_cleaning_tasks (booking_room_id);
