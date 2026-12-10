BEGIN;
CREATE INDEX bookings_departures_idx ON bookings(status, check_out, id);
CREATE INDEX booking_nights_active_date_idx ON booking_nights(stay_date, room_type_id)
    WHERE released_at IS NULL;
COMMIT;
