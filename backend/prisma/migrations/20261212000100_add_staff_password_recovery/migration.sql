ALTER TABLE staff_users
    ADD COLUMN password_reset_hash VARCHAR(64),
    ADD COLUMN password_reset_expires_at TIMESTAMPTZ(3),
    ADD CONSTRAINT staff_users_password_reset_pair
        CHECK ((password_reset_hash IS NULL) = (password_reset_expires_at IS NULL));

CREATE UNIQUE INDEX staff_users_password_reset_hash_key ON staff_users(password_reset_hash);
