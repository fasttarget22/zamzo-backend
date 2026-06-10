-- Migration 007: In-App Chat System
-- Adds sender_uuid (UUID), soft-delete support, and performance indexes.
-- Safe to re-run.

-- ── chat_messages table ───────────────────────────────────────────────────────

-- sender_uuid stores the JWT userId (UUID) of the sender.
-- The legacy sender_id TEXT column remains for backward compatibility.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS sender_uuid  UUID;

-- Soft-delete: mark messages as deleted without losing audit trail.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS is_deleted   BOOLEAN     NOT NULL DEFAULT FALSE;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS deleted_at   TIMESTAMPTZ;

-- ── indexes ───────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_chat_ride_created
  ON chat_messages(ride_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_chat_sender_uuid
  ON chat_messages(sender_uuid);

CREATE INDEX IF NOT EXISTS idx_chat_ride_active
  ON chat_messages(ride_id) WHERE is_deleted = FALSE;

-- ── Row-Level Security ────────────────────────────────────────────────────────
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename  = 'chat_messages'
      AND policyname = 'chat_service_all'
  ) THEN
    CREATE POLICY chat_service_all ON chat_messages
      FOR ALL TO service_role
      USING (true) WITH CHECK (true);
  END IF;
END $$;
