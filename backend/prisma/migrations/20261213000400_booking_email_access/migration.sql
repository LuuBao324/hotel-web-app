ALTER TYPE booking_event_type ADD VALUE 'OWNER_LINKED';

CREATE TABLE booking_view_links (
    booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON UPDATE CASCADE ON DELETE CASCADE,
    token_hash char(64) NOT NULL UNIQUE
);

CREATE TABLE booking_email_challenges (
    id uuid PRIMARY KEY,
    email varchar(254) NOT NULL,
    code_hash char(64) NOT NULL,
    expires_at timestamptz(3) NOT NULL,
    access_hash char(64) UNIQUE,
    access_expires_at timestamptz(3)
);
CREATE INDEX booking_email_challenges_expires_at_idx ON booking_email_challenges(expires_at);

ALTER TABLE booking_access_grants ADD COLUMN email_challenge_id uuid
    REFERENCES booking_email_challenges(id) ON UPDATE CASCADE ON DELETE CASCADE;
CREATE INDEX booking_access_grants_email_challenge_id_idx ON booking_access_grants(email_challenge_id);
CREATE INDEX bookings_guest_email_lower_idx ON bookings (lower(guest_email));
