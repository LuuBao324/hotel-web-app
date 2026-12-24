ALTER TABLE room_maintenance_blocks ADD COLUMN room_type_id INTEGER;

UPDATE room_maintenance_blocks AS block
SET room_type_id = room.room_type_id
FROM physical_rooms AS room
WHERE room.id = block.physical_room_id;

ALTER TABLE room_maintenance_blocks ALTER COLUMN room_type_id SET NOT NULL;
ALTER TABLE room_maintenance_blocks ADD CONSTRAINT room_maintenance_blocks_room_type_id_fkey
    FOREIGN KEY (room_type_id) REFERENCES room_types(id) ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE INDEX room_maintenance_type_dates_idx
ON room_maintenance_blocks (room_type_id, start_date, end_date);

CREATE FUNCTION room_maintenance_count(type_id INTEGER, night DATE)
RETURNS INTEGER
LANGUAGE sql STABLE AS $$
    SELECT COUNT(*)::integer
    FROM room_maintenance_blocks
    WHERE room_type_id = type_id
      AND start_date <= night AND night < end_date
      AND (cancelled_at IS NULL OR night < (cancelled_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
$$;
