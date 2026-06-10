-- Migration 003: Real-time bidding system for Zamzo
-- Safe to run on existing databases (CREATE TABLE IF NOT EXISTS)
-- Run in Supabase SQL Editor after 001_users.sql and 002_rides.sql

-- ─── bids table ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS bids (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id       UUID NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  driver_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  offered_price NUMERIC(10, 2) NOT NULL
                  CHECK (offered_price >= 50 AND offered_price <= 5000),
  eta_minutes   INTEGER NOT NULL
                  CHECK (eta_minutes >= 1 AND eta_minutes <= 60),
  status        TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'accepted', 'rejected', 'expired', 'countered')),
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- One active bid per (ride, driver) pair; rejected bids allow re-bidding.
  CONSTRAINT uq_bids_ride_driver UNIQUE (ride_id, driver_id)
);

-- ─── bid_history table ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS bid_history (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id         UUID NOT NULL REFERENCES bids(id) ON DELETE CASCADE,
  ride_id        UUID NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  counter_price  NUMERIC(10, 2) NOT NULL
                   CHECK (counter_price >= 50 AND counter_price <= 5000),
  counter_status TEXT NOT NULL DEFAULT 'pending'
                   CHECK (counter_status IN ('pending', 'accepted', 'rejected', 'expired')),
  expires_at     TIMESTAMPTZ NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── Indexes ─────────────────────────────────────────────────────────────────

-- Fast lookup: all active bids for a ride (passenger polling)
CREATE INDEX IF NOT EXISTS idx_bids_ride_status
  ON bids (ride_id, status);

-- Fast lookup: all bids by a driver (rate-limit count)
CREATE INDEX IF NOT EXISTS idx_bids_driver_created
  ON bids (driver_id, created_at);

-- Fast lookup: counter offers for a bid
CREATE INDEX IF NOT EXISTS idx_bid_history_bid_id
  ON bid_history (bid_id);

-- Fast lookup: pending counters by expiry (background cleanup if desired)
CREATE INDEX IF NOT EXISTS idx_bid_history_expires
  ON bid_history (expires_at)
  WHERE counter_status = 'pending';

-- ─── Auto-update updated_at ──────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_bids_updated_at ON bids;
CREATE TRIGGER trg_bids_updated_at
  BEFORE UPDATE ON bids
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── Row-Level Security ───────────────────────────────────────────────────────
-- The backend connects with the service-role key and bypasses RLS.
-- Enable RLS so direct client connections cannot read other users' bid data.

ALTER TABLE bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE bid_history ENABLE ROW LEVEL SECURITY;

-- Service role (backend) bypasses all policies automatically.
