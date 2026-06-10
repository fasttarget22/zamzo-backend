-- Migration 006: Ratings System
-- Fixes schema column name inconsistency (rated_id → ratee_id) and adds
-- rater_type column. Safe to re-run.

-- ── ratings table ─────────────────────────────────────────────────────────────

-- If schema.sql was applied, the column is named rated_id. Rename it to ratee_id.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'ratings'
      AND column_name  = 'rated_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'ratings'
      AND column_name  = 'ratee_id'
  ) THEN
    ALTER TABLE ratings RENAME COLUMN rated_id TO ratee_id;
  END IF;
END $$;

-- Ensure ratee_id exists (fresh DB without schema.sql rated_id column)
ALTER TABLE ratings ADD COLUMN IF NOT EXISTS ratee_id TEXT;

-- Who gave the rating (passenger / driver / admin)
ALTER TABLE ratings ADD COLUMN IF NOT EXISTS rater_type TEXT
  CHECK (rater_type IN ('passenger', 'driver', 'admin'));

-- ── indexes ───────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_ratings_ratee_id    ON ratings(ratee_id);
CREATE INDEX IF NOT EXISTS idx_ratings_rater_id    ON ratings(rater_id);
CREATE INDEX IF NOT EXISTS idx_ratings_ride_id     ON ratings(ride_id);
CREATE INDEX IF NOT EXISTS idx_ratings_created_at  ON ratings(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ratings_rater_type  ON ratings(rater_type);

-- ── Row-Level Security ────────────────────────────────────────────────────────
ALTER TABLE ratings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename  = 'ratings'
      AND policyname = 'ratings_service_all'
  ) THEN
    -- Backend uses the service-role key which bypasses RLS.
    -- Public read is handled at the application layer (no-auth endpoint).
    CREATE POLICY ratings_service_all ON ratings
      FOR ALL TO service_role
      USING (true) WITH CHECK (true);
  END IF;
END $$;
