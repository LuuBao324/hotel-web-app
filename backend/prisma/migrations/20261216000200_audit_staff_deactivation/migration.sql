ALTER TABLE staff_users
    ADD COLUMN disabled_at TIMESTAMPTZ(3),
    ADD COLUMN disabled_by_id UUID REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    ADD CONSTRAINT staff_deactivation_audit_check CHECK (
        (disabled_at IS NULL AND disabled_by_id IS NULL) OR
        (disabled_at IS NOT NULL AND disabled_by_id IS NOT NULL AND disabled_by_id <> id
            AND NOT is_active AND activation_hash IS NULL)
    );
