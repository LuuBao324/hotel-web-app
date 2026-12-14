BEGIN;

ALTER TABLE booking_nights ADD COLUMN room_position SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE booking_room_nights ADD COLUMN room_position SMALLINT NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX booking_rooms_booking_id_position_room_type_id_key ON booking_rooms(booking_id, position, room_type_id);

ALTER TABLE booking_room_nights DROP CONSTRAINT booking_room_nights_booking_id_stay_date_fkey;
ALTER TABLE booking_nights DROP CONSTRAINT booking_nights_pkey;
ALTER TABLE booking_nights DROP CONSTRAINT booking_nights_booking_fkey;
ALTER TABLE booking_nights ADD CONSTRAINT booking_nights_pkey PRIMARY KEY (booking_id, stay_date, room_position);
ALTER TABLE booking_nights ADD CONSTRAINT booking_nights_order_fkey FOREIGN KEY (booking_id)
    REFERENCES bookings(id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE booking_nights ADD CONSTRAINT booking_nights_booking_fkey FOREIGN KEY (booking_id, room_position, room_type_id)
    REFERENCES booking_rooms(booking_id, position, room_type_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE booking_room_nights ADD CONSTRAINT booking_room_nights_booking_unit_night_fkey
    FOREIGN KEY (booking_id, stay_date, room_position)
    REFERENCES booking_nights(booking_id, stay_date, room_position) ON DELETE RESTRICT ON UPDATE RESTRICT;
DROP INDEX booking_room_nights_active_booking_key;
CREATE UNIQUE INDEX booking_room_nights_active_booking_key
    ON booking_room_nights(booking_id, stay_date, room_position) WHERE released_at IS NULL;

COMMIT;
