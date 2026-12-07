-- Supports bounded arrival lists when staff do not filter by status.
CREATE INDEX bookings_all_arrivals_idx ON bookings (check_in, id);
