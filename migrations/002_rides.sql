-- Migration 002: Ride request system columns for Zamzo
-- Safe to run on existing databases (ADD COLUMN IF NOT EXISTS)
-- Run in Supabase SQL Editor

-- ─── Add lat/lng columns to rides (existing schema uses JSONB pickup_location) ─

ALTER TABLE rides ADD COLUMN IF NOT EXISTS passenger_uuid   UUID;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS pickup_lat       FLOAT8;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS pickup_lng       FLOAT8;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS dropoff_lat      FLOAT8;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS dropoff_lng      FLOAT8;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS estimated_fare   FLOAT8;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS expires_at       TIMESTAMPTZ;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS cancelled_at     TIMESTAMPTZ;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS completed_at     TIMESTAMPTZ;

-- ─── Indexes ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_rides_passenger_uuid ON rides(passenger_uuid);
CREATE INDEX IF NOT EXISTS idx_rides_status         ON rides(status);
CREATE INDEX IF NOT EXISTS idx_rides_expires_at     ON rides(expires_at);
CREATE INDEX IF NOT EXISTS idx_rides_created_at     ON rides(created_at);
CREATE INDEX IF NOT EXISTS idx_rides_pickup_lat     ON rides(pickup_lat);
CREATE INDEX IF NOT EXISTS idx_rides_pickup_lng     ON rides(pickup_lng);

-- ─── Rate-limiting index ──────────────────────────────────────────────────────
-- Speeds up "count rides by passenger in last hour" query
CREATE INDEX IF NOT EXISTS idx_rides_passenger_uuid_created
  ON rides(passenger_uuid, created_at);

-- ─── Full target schema (reference / fresh install) ───────────────────────────
--
-- CREATE TABLE IF NOT EXISTS rides (
--   id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
--   passenger_uuid UUID        REFERENCES users(id),
--   passenger_id   TEXT        REFERENCES users(phone_number),  -- legacy FK
--   pickup_location   JSONB,                                    -- legacy JSONB
--   dropoff_location  JSONB,
--   pickup_lat     FLOAT8,
--   pickup_lng     FLOAT8,
--   dropoff_lat    FLOAT8,
--   dropoff_lng    FLOAT8,
--   estimated_fare FLOAT8,
--   suggested_price   NUMERIC,
--   final_price       NUMERIC,
--   status         TEXT        NOT NULL DEFAULT 'requested',
--   expires_at     TIMESTAMPTZ,
--   cancelled_at   TIMESTAMPTZ,
--   completed_at   TIMESTAMPTZ,
--   created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
-- );
