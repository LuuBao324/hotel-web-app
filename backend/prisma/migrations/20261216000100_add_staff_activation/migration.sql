ALTER TABLE staff_users
    ADD COLUMN display_name VARCHAR(120),
    ADD COLUMN activation_hash VARCHAR(64),
    ADD COLUMN activation_expires_at TIMESTAMPTZ(3),
    ADD COLUMN invited_by_id UUID REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    ADD CONSTRAINT staff_activation_state_check CHECK (
        (activation_hash IS NULL AND activation_expires_at IS NULL) OR
        (activation_hash IS NOT NULL AND activation_expires_at IS NOT NULL AND NOT is_active
            AND display_name IS NOT NULL AND invited_by_id IS NOT NULL)
    );
