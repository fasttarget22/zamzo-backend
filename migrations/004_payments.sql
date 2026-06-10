-- Migration 004: Payment subscription system for Zamzo
-- PKR 1500/month manual subscription, 60-day free trial, no payment gateway
-- Safe to run on existing databases (ADD COLUMN IF NOT EXISTS / CREATE IF NOT EXISTS)
-- Run in Supabase SQL Editor after 001_users.sql, 002_rides.sql, 003_bids.sql

-- ─── Enhance drivers_payment ──────────────────────────────────────────────────
-- schema.sql has a minimal shape; add the columns the payment routes need

ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS in_free_trial          BOOLEAN      NOT NULL DEFAULT true;
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS free_trial_end_date    TIMESTAMPTZ;
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS payment_status         TEXT         NOT NULL DEFAULT 'trial'
  CHECK (payment_status IN ('trial', 'active', 'pending', 'overdue'));
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS outstanding_amount     NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS last_payment_date      DATE;
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS last_payment_method    TEXT;
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS months_paid            INTEGER      NOT NULL DEFAULT 0;
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS next_payment_due_date  DATE;
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS can_accept_requests    BOOLEAN      NOT NULL DEFAULT true;
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS updated_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW();

-- Backfill: map legacy `status` column → new columns where they don't exist yet
UPDATE drivers_payment
   SET in_free_trial = (status = 'trial'),
       payment_status = COALESCE(payment_status, status, 'trial'),
       free_trial_end_date = COALESCE(free_trial_end_date, trial_end)
 WHERE in_free_trial IS NULL OR in_free_trial = true;

-- ─── Enhance payment_records ──────────────────────────────────────────────────

ALTER TABLE payment_records ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE payment_records ADD COLUMN IF NOT EXISTS notes           TEXT;

-- ─── Indexes ──────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_drivers_payment_status
  ON drivers_payment(payment_status);

CREATE INDEX IF NOT EXISTS idx_drivers_payment_can_accept
  ON drivers_payment(can_accept_requests);

-- Fast lookup: drivers whose trial expires soon (admin dashboard)
CREATE INDEX IF NOT EXISTS idx_drivers_payment_trial_end
  ON drivers_payment(free_trial_end_date)
  WHERE in_free_trial = true;

CREATE INDEX IF NOT EXISTS idx_payment_records_driver_date
  ON payment_records(driver_id, payment_date DESC);

-- ─── Auto-update updated_at ──────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_drivers_payment_updated_at ON drivers_payment;
CREATE TRIGGER trg_drivers_payment_updated_at
  BEFORE UPDATE ON drivers_payment
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── Row-Level Security ───────────────────────────────────────────────────────
-- Backend uses service-role key (bypasses RLS).
-- Enable RLS so direct client connections can't read other drivers' payment data.

ALTER TABLE drivers_payment ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_records ENABLE ROW LEVEL SECURITY;

-- ─── Target schema (fresh install reference) ─────────────────────────────────
--
-- CREATE TABLE IF NOT EXISTS drivers_payment (
--   driver_id              TEXT          PRIMARY KEY REFERENCES users(phone_number),
--   in_free_trial          BOOLEAN       NOT NULL DEFAULT true,
--   free_trial_end_date    TIMESTAMPTZ,
--   payment_status         TEXT          NOT NULL DEFAULT 'trial'
--                            CHECK (payment_status IN ('trial','active','pending','overdue')),
--   outstanding_amount     NUMERIC(10,2) NOT NULL DEFAULT 0,
--   last_payment_date      DATE,
--   last_payment_method    TEXT,
--   months_paid            INTEGER       NOT NULL DEFAULT 0,
--   next_payment_due_date  DATE,
--   can_accept_requests    BOOLEAN       NOT NULL DEFAULT true,
--   created_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
--   updated_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW()
-- );
--
-- CREATE TABLE IF NOT EXISTS payment_records (
--   id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
--   driver_id       TEXT          NOT NULL REFERENCES users(phone_number),
--   amount          NUMERIC(10,2) NOT NULL CHECK (amount > 0),
--   payment_date    DATE          NOT NULL,
--   payment_method  TEXT          NOT NULL DEFAULT 'cash',
--   recorded_by     TEXT          REFERENCES users(phone_number),
--   notes           TEXT,
--   created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
-- );
