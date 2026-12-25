BEGIN;
SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh';
DO $$
BEGIN
    IF current_database() <> 'availability_profile' OR EXISTS (SELECT 1 FROM bookings) THEN
        RAISE EXCEPTION 'Load only into a fresh availability_profile database after running the room seed';
    END IF;
END
$$;

-- Completed stays keep their consumed historical nights. Future stock comes from the room seed.
INSERT INTO room_inventory_days (room_type_id, stay_date, allotment)
SELECT r.id, CURRENT_DATE - days.ago, 10
FROM room_types r CROSS JOIN generate_series(1, 3650) AS days(ago)
ON CONFLICT DO NOTHING;

INSERT INTO bookings (
    id, reference, room_type_id, check_in, check_out, guests, guest_name, guest_email,
    guest_phone, status, room_name_snapshot, room_subtotal_vnd, total_vnd, policy_snapshot,
    cancellation_deadline_at, created_at, updated_at, checked_in_at, checked_out_at
)
SELECT gen_random_uuid(), 'PROFILE-' || r.id || '-' || days.ago || '-' || units.n, r.id,
    CURRENT_DATE - days.ago, CURRENT_DATE - days.ago + 1, 1, 'Profile Guest',
    'profile@example.test', '000', 'CHECKED_OUT', r.name, 1000000, 1000000,
    '{"version":"profile"}', CURRENT_DATE - days.ago - 1, CURRENT_DATE - days.ago - 2,
    CURRENT_DATE - days.ago + 1, CURRENT_DATE - days.ago, CURRENT_DATE - days.ago + 1
FROM room_types r CROSS JOIN generate_series(1, 3650) AS days(ago)
CROSS JOIN generate_series(1, 4) AS units(n);

INSERT INTO bookings (
    id, reference, room_type_id, check_in, check_out, guests, guest_name, guest_email,
    guest_phone, status, room_name_snapshot, room_subtotal_vnd, total_vnd, policy_snapshot,
    cancellation_deadline_at, updated_at
)
SELECT gen_random_uuid(), 'PROFILE-UPCOMING-' || r.id || '-' || nights.offset_day, r.id,
    CURRENT_DATE + nights.offset_day, CURRENT_DATE + nights.offset_day + 1, 1,
    'Profile Guest', 'profile@example.test', '000', 'CONFIRMED', r.name,
    1000000, 1000000, '{"version":"profile"}', CURRENT_DATE, CURRENT_TIMESTAMP
FROM room_types r CROSS JOIN generate_series(1, 7) AS nights(offset_day)
WHERE r.id = (SELECT min(id) FROM room_types);

INSERT INTO staff_users (id, normalized_email, password_hash, role, updated_at, is_active)
VALUES (gen_random_uuid(), 'profile-staff@example.test', '$argon2id$disabled-profile-fixture', 'ADMIN', now(), false);

INSERT INTO physical_rooms (number, floor, room_type_id, updated_at)
SELECT 'PROFILE-01', 1, min(id), now() FROM room_types;

INSERT INTO room_maintenance_blocks (id, physical_room_id, room_type_id, start_date, end_date, reason, created_by_id)
SELECT gen_random_uuid(), room.id, room.room_type_id, CURRENT_DATE + 2, CURRENT_DATE + 3,
    'Profile maintenance', staff.id
FROM physical_rooms room CROSS JOIN staff_users staff
WHERE room.number = 'PROFILE-01' AND staff.normalized_email = 'profile-staff@example.test';

INSERT INTO booking_nights (booking_id, stay_date, room_type_id, price_vnd, room_position)
SELECT id, check_in, room_type_id, 1000000, 1 FROM bookings;
COMMIT;
ANALYZE;
