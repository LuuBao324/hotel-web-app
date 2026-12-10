BEGIN;
CREATE TYPE conversation_status AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE chat_sender AS ENUM ('GUEST', 'STAFF', 'ASSISTANT');
CREATE TABLE conversations (
    id UUID PRIMARY KEY,
    token_hash VARCHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    display_name VARCHAR(80) NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 80),
    status conversation_status NOT NULL DEFAULT 'OPEN',
    message_count INTEGER NOT NULL DEFAULT 0 CHECK (message_count BETWEEN 0 AND 200),
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ(3) NOT NULL,
    CHECK (expires_at > created_at AND updated_at >= created_at)
);
CREATE INDEX conversations_inbox_idx ON conversations(status, updated_at, id);
CREATE TABLE chat_messages (
    id UUID PRIMARY KEY,
    conversation_id UUID NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence BETWEEN 1 AND 200),
    client_message_id UUID NOT NULL,
    sender chat_sender NOT NULL,
    staff_user_id UUID,
    content VARCHAR(2000) NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chat_messages_conversation_fkey FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT chat_messages_staff_fkey FOREIGN KEY (staff_user_id) REFERENCES staff_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT chat_messages_sequence_key UNIQUE (conversation_id, sequence),
    CONSTRAINT chat_messages_submission_key UNIQUE (conversation_id, client_message_id),
    CHECK ((sender = 'STAFF') = (staff_user_id IS NOT NULL))
);
COMMIT;
