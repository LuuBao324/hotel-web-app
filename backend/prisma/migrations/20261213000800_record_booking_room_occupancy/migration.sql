ALTER TABLE booking_rooms ADD COLUMN guest_count SMALLINT
    CHECK (guest_count BETWEEN 1 AND 20);

UPDATE booking_rooms AS room
SET guest_count = booking.guests
FROM bookings AS booking
WHERE booking.id = room.booking_id
    AND room.position = 1
    AND booking.guests BETWEEN 1 AND 20
    AND NOT EXISTS (
        SELECT 1 FROM booking_rooms AS other
        WHERE other.booking_id = booking.id AND other.position > 1
    );
