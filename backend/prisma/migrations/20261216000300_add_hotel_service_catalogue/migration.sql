CREATE TYPE "HotelServiceUnit" AS ENUM ('PER_GUEST', 'PER_STAY');

CREATE TABLE hotel_services (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL CHECK (length(btrim(name)) > 0),
    description VARCHAR(1000) NOT NULL CHECK (length(btrim(description)) > 0),
    price_vnd INTEGER NOT NULL CHECK (price_vnd >= 0),
    unit "HotelServiceUnit" NOT NULL,
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ(3) NOT NULL
);

CREATE INDEX hotel_services_is_published_id_idx ON hotel_services (is_published, id);
