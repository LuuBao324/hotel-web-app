CREATE TABLE guest_accounts (
    id uuid PRIMARY KEY, google_subject varchar(255) NOT NULL UNIQUE,
    email varchar(254) NOT NULL, name varchar(120) NOT NULL, phone varchar(32) NOT NULL DEFAULT ''
);
CREATE TABLE guest_sessions (
    token_hash char(64) PRIMARY KEY, guest_id uuid NOT NULL REFERENCES guest_accounts(id) ON UPDATE CASCADE ON DELETE CASCADE,
    expires_at timestamptz(3) NOT NULL
);
CREATE INDEX guest_sessions_expires_at_idx ON guest_sessions(expires_at);
ALTER TABLE bookings ADD COLUMN owner_id uuid REFERENCES guest_accounts(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    ADD COLUMN payment_choice varchar(16) NOT NULL DEFAULT 'HOTEL' CHECK (payment_choice IN ('HOTEL','ONLINE_SANDBOX'));
CREATE INDEX bookings_owner_id_created_at_idx ON bookings(owner_id,created_at);
ALTER TABLE booking_access_grants ADD COLUMN guest_session_hash char(64) REFERENCES guest_sessions(token_hash) ON UPDATE CASCADE ON DELETE CASCADE;
CREATE INDEX booking_access_grants_guest_session_hash_idx ON booking_access_grants(guest_session_hash);
