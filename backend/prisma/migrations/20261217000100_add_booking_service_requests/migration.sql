CREATE TYPE "BookingServiceStatus" AS ENUM ('REQUESTED', 'SCHEDULED', 'FULFILLED', 'CANCELLED');

CREATE TABLE booking_service_requests (
    id UUID PRIMARY KEY,
    booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    service_id INTEGER NOT NULL REFERENCES hotel_services(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    service_name VARCHAR(100) NOT NULL,
    unit "HotelServiceUnit" NOT NULL,
    unit_price_vnd INTEGER NOT NULL CHECK (unit_price_vnd >= 0),
    quantity INTEGER NOT NULL CHECK (quantity > 0 AND (unit <> 'PER_STAY' OR quantity = 1)),
    service_date DATE NOT NULL,
    status "BookingServiceStatus" NOT NULL DEFAULT 'REQUESTED',
    created_by_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    updated_by_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ(3) NOT NULL
);

CREATE INDEX booking_service_requests_booking_id_created_at_id_idx
    ON booking_service_requests (booking_id, created_at, id);
