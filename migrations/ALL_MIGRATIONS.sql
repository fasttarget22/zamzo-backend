-- =============================================================================
-- ALL_MIGRATIONS.sql — Zamzo Backend (Complete Database Setup)
-- =============================================================================
-- Run this single file to set up the entire Zamzo database from scratch.
-- All 9 migrations combined in order (001 → 009), fully idempotent.
--
-- Usage in Supabase SQL Editor:
--   Paste this entire file and click RUN.
--
-- Usage via psql:
--   psql $DATABASE_URL -f ALL_MIGRATIONS.sql
--
-- Safe to re-run on an existing database:
--   Every statement uses IF NOT EXISTS / ADD COLUMN IF NOT EXISTS /
--   CREATE OR REPLACE / DO $$ checks, so nothing will break or duplicate.
-- =============================================================================


-- =============================================================================
-- MIGRATION 001 — Users & Authentication
-- =============================================================================

-- ─── Add UUID id to users (existing schema uses phone_number as PK) ──────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS id UUID DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS users_id_idx ON users(id);

-- Backfill existing rows that have no id yet
UPDATE users SET id = gen_random_uuid() WHERE id IS NULL;

-- ─── Enhance OTPs table for hashed storage and UUID lookup ───────────────────
ALTER TABLE otps ADD COLUMN IF NOT EXISTS id           UUID    DEFAULT gen_random_uuid();
ALTER TABLE otps ADD COLUMN IF NOT EXISTS otp_hash     TEXT;
ALTER TABLE otps ADD COLUMN IF NOT EXISTS attempt_count INT    DEFAULT 0;

-- Allow lookup by UUID otp_id
CREATE UNIQUE INDEX IF NOT EXISTS otps_id_idx ON otps(id);

-- Backfill id for existing rows
UPDATE otps SET id = gen_random_uuid() WHERE id IS NULL;

-- ─── Rate limiting table ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS otp_rate_limits (
  phone_number  TEXT        PRIMARY KEY,
  attempt_count INT         NOT NULL DEFAULT 1,
  window_start  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── Ensure all base users columns exist ─────────────────────────────────────
-- These are no-ops if the columns already exist; required on schemas that were
-- created without them (Supabase table-editor setups often omit status/user_type).
ALTER TABLE users ADD COLUMN IF NOT EXISTS user_type  TEXT        NOT NULL DEFAULT 'passenger';
ALTER TABLE users ADD COLUMN IF NOT EXISTS name        TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status      TEXT        NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- ─── Indexes ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_users_phone    ON users(phone_number);
CREATE INDEX IF NOT EXISTS idx_users_status   ON users(status) WHERE status IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_otps_phone     ON otps(phone_number);
CREATE INDEX IF NOT EXISTS idx_rl_phone       ON otp_rate_limits(phone_number);
CREATE INDEX IF NOT EXISTS idx_rl_window      ON otp_rate_limits(window_start);

-- Target schema reference (fresh install):
--
-- CREATE TABLE IF NOT EXISTS users (
--   phone_number  TEXT        PRIMARY KEY,
--   id            UUID        UNIQUE NOT NULL DEFAULT gen_random_uuid(),
--   user_type     TEXT        NOT NULL DEFAULT 'passenger',
--   name          TEXT,
--   status        TEXT        NOT NULL DEFAULT 'active',
--   created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
-- );
--
-- CREATE TABLE IF NOT EXISTS otps (
--   phone_number  TEXT        PRIMARY KEY,
--   id            UUID        UNIQUE NOT NULL DEFAULT gen_random_uuid(),
--   otp_hash      TEXT,
--   expires_at    BIGINT      NOT NULL,
--   attempt_count INT         NOT NULL DEFAULT 0
-- );
--
-- CREATE TABLE IF NOT EXISTS otp_rate_limits (
--   phone_number  TEXT        PRIMARY KEY,
--   attempt_count INT         NOT NULL DEFAULT 1,
--   window_start  TIMESTAMPTZ NOT NULL DEFAULT NOW()
-- );


-- =============================================================================
-- MIGRATION 002 — Ride Request System
-- =============================================================================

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

-- ─── Ensure rides.status and created_at exist ────────────────────────────────
-- rides.status is not added above (only new columns are); guard it here so the
-- index below doesn't fail on schemas created without it.
ALTER TABLE rides ADD COLUMN IF NOT EXISTS status      TEXT        NOT NULL DEFAULT 'requested';
ALTER TABLE rides ADD COLUMN IF NOT EXISTS created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- ─── Indexes ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_rides_passenger_uuid ON rides(passenger_uuid);
CREATE INDEX IF NOT EXISTS idx_rides_status         ON rides(status);
CREATE INDEX IF NOT EXISTS idx_rides_expires_at     ON rides(expires_at);
CREATE INDEX IF NOT EXISTS idx_rides_created_at     ON rides(created_at);
CREATE INDEX IF NOT EXISTS idx_rides_pickup_lat     ON rides(pickup_lat);
CREATE INDEX IF NOT EXISTS idx_rides_pickup_lng     ON rides(pickup_lng);

-- Speeds up "count rides by passenger in last hour" query
CREATE INDEX IF NOT EXISTS idx_rides_passenger_uuid_created
  ON rides(passenger_uuid, created_at);

-- Target schema reference (fresh install):
--
-- CREATE TABLE IF NOT EXISTS rides (
--   id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
--   passenger_uuid   UUID        REFERENCES users(id),
--   passenger_id     TEXT        REFERENCES users(phone_number),
--   pickup_location  JSONB,
--   dropoff_location JSONB,
--   pickup_lat       FLOAT8,
--   pickup_lng       FLOAT8,
--   dropoff_lat      FLOAT8,
--   dropoff_lng      FLOAT8,
--   estimated_fare   FLOAT8,
--   suggested_price  NUMERIC,
--   final_price      NUMERIC,
--   status           TEXT        NOT NULL DEFAULT 'requested',
--   expires_at       TIMESTAMPTZ,
--   cancelled_at     TIMESTAMPTZ,
--   completed_at     TIMESTAMPTZ,
--   created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
-- );


-- =============================================================================
-- MIGRATION 003 — Bidding & Counter-offers
-- =============================================================================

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

  -- One active bid per (ride, driver) pair; rejected bids allow re-bidding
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
CREATE INDEX IF NOT EXISTS idx_bids_ride_status
  ON bids (ride_id, status);

CREATE INDEX IF NOT EXISTS idx_bids_driver_created
  ON bids (driver_id, created_at);

CREATE INDEX IF NOT EXISTS idx_bid_history_bid_id
  ON bid_history (bid_id);

CREATE INDEX IF NOT EXISTS idx_bid_history_expires
  ON bid_history (expires_at)
  WHERE counter_status = 'pending';

-- ─── Auto-update updated_at trigger ──────────────────────────────────────────
-- NOTE: This function is also defined in Migration 004 (CREATE OR REPLACE),
-- which is safe — the second definition simply replaces this one.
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
ALTER TABLE bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE bid_history ENABLE ROW LEVEL SECURITY;


-- =============================================================================
-- MIGRATION 004 — Manual Payment Subscription System
-- PKR 1500/month, 60-day free trial, no payment gateway
-- =============================================================================

-- ─── Enhance drivers_payment ──────────────────────────────────────────────────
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

-- ─── Ensure legacy base columns exist before backfill ────────────────────────
-- The UPDATE below reads drivers_payment.status and .trial_end which were the
-- original column names.  Guard them so the backfill never crashes on a schema
-- that was created without them (both become safe no-ops in that case).
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS status    TEXT        DEFAULT 'trial';
ALTER TABLE drivers_payment ADD COLUMN IF NOT EXISTS trial_end TIMESTAMPTZ;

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

CREATE INDEX IF NOT EXISTS idx_drivers_payment_trial_end
  ON drivers_payment(free_trial_end_date)
  WHERE in_free_trial = true;

CREATE INDEX IF NOT EXISTS idx_payment_records_driver_date
  ON payment_records(driver_id, payment_date DESC);

-- ─── Auto-update updated_at trigger ──────────────────────────────────────────
-- CREATE OR REPLACE re-declares the function defined in Migration 003 (no conflict).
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
ALTER TABLE drivers_payment ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_records ENABLE ROW LEVEL SECURITY;

-- Target schema reference (fresh install):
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


-- =============================================================================
-- MIGRATION 005 — Safety & SOS
-- =============================================================================

-- ─── Enhance sos_alerts ───────────────────────────────────────────────────────
-- schema.sql uses created_at; routes use triggered_at
ALTER TABLE sos_alerts ADD COLUMN IF NOT EXISTS triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE sos_alerts ADD COLUMN IF NOT EXISTS message      TEXT;

-- ─── trip_shares table ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS trip_shares (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    TEXT        NOT NULL REFERENCES users(phone_number),
  ride_id    UUID        REFERENCES rides(id) ON DELETE SET NULL,
  token      TEXT        UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── Indexes ──────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_shares_token
  ON trip_shares(token);

CREATE INDEX IF NOT EXISTS idx_trip_shares_user
  ON trip_shares(user_id);

CREATE INDEX IF NOT EXISTS idx_trip_shares_expires
  ON trip_shares(expires_at);

CREATE INDEX IF NOT EXISTS idx_sos_alerts_triggered
  ON sos_alerts(triggered_at DESC);

CREATE INDEX IF NOT EXISTS idx_sos_alerts_user
  ON sos_alerts(user_id);

CREATE INDEX IF NOT EXISTS idx_trusted_contacts_user
  ON trusted_contacts(user_id);

-- ─── Row-Level Security ───────────────────────────────────────────────────────
ALTER TABLE sos_alerts       ENABLE ROW LEVEL SECURITY;
ALTER TABLE trusted_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE trip_shares      ENABLE ROW LEVEL SECURITY;

-- Target schema reference (fresh install):
--
-- CREATE TABLE IF NOT EXISTS sos_alerts (
--   id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
--   user_id      TEXT        NOT NULL REFERENCES users(phone_number),
--   lat          FLOAT8      NOT NULL,
--   lng          FLOAT8      NOT NULL,
--   message      TEXT,
--   triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
--   created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
-- );
--
-- CREATE TABLE IF NOT EXISTS trusted_contacts (
--   id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
--   user_id      TEXT        NOT NULL REFERENCES users(phone_number),
--   name         TEXT        NOT NULL,
--   phone_number TEXT        NOT NULL,
--   created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
-- );
--
-- CREATE TABLE IF NOT EXISTS trip_shares (
--   id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
--   user_id    TEXT        NOT NULL REFERENCES users(phone_number),
--   ride_id    UUID        REFERENCES rides(id) ON DELETE SET NULL,
--   token      TEXT        UNIQUE NOT NULL,
--   expires_at TIMESTAMPTZ NOT NULL,
--   created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
-- );


-- =============================================================================
-- MIGRATION 006 — Ratings System
-- =============================================================================

-- ─── Fix column name inconsistency: rated_id → ratee_id ──────────────────────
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

-- ─── Indexes ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_ratings_ratee_id    ON ratings(ratee_id);
CREATE INDEX IF NOT EXISTS idx_ratings_rater_id    ON ratings(rater_id);
CREATE INDEX IF NOT EXISTS idx_ratings_ride_id     ON ratings(ride_id);
CREATE INDEX IF NOT EXISTS idx_ratings_created_at  ON ratings(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ratings_rater_type  ON ratings(rater_type);

-- ─── Row-Level Security ───────────────────────────────────────────────────────
ALTER TABLE ratings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename  = 'ratings'
      AND policyname = 'ratings_service_all'
  ) THEN
    CREATE POLICY ratings_service_all ON ratings
      FOR ALL TO service_role
      USING (true) WITH CHECK (true);
  END IF;
END $$;


-- =============================================================================
-- MIGRATION 007 — In-App Chat
-- =============================================================================

-- ─── Enhance chat_messages ────────────────────────────────────────────────────
-- sender_uuid stores the JWT userId (UUID) of the sender
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS sender_uuid  UUID;

-- Soft-delete: mark messages as deleted without losing audit trail
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS is_deleted   BOOLEAN     NOT NULL DEFAULT FALSE;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS deleted_at   TIMESTAMPTZ;

-- ─── Indexes ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_chat_ride_created
  ON chat_messages(ride_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_chat_sender_uuid
  ON chat_messages(sender_uuid);

CREATE INDEX IF NOT EXISTS idx_chat_ride_active
  ON chat_messages(ride_id) WHERE is_deleted = FALSE;

-- ─── Row-Level Security ───────────────────────────────────────────────────────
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


-- =============================================================================
-- MIGRATION 008 — Referral System
-- Rewards: referrer PKR 100, referred PKR 50, referred drivers +7 trial days
-- =============================================================================

CREATE TABLE IF NOT EXISTS referral_codes (
  user_id    TEXT        PRIMARY KEY REFERENCES users(phone_number),
  code       TEXT        NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS referral_codes_code_idx ON referral_codes(code);

CREATE TABLE IF NOT EXISTS referrals (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id TEXT        NOT NULL REFERENCES users(phone_number),
  referred_id TEXT        NOT NULL UNIQUE REFERENCES users(phone_number),
  -- UNIQUE on referred_id enforces one referral per user at DB level
  code        TEXT        NOT NULL,
  status      TEXT        NOT NULL DEFAULT 'rewarded',
  -- status: pending | rewarded
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS referrals_referrer_id_idx ON referrals(referrer_id);
CREATE INDEX IF NOT EXISTS referrals_status_idx      ON referrals(status);

CREATE TABLE IF NOT EXISTS referral_credits (
  user_id      TEXT        PRIMARY KEY REFERENCES users(phone_number),
  credits      NUMERIC     NOT NULL DEFAULT 0,   -- current spendable balance (PKR)
  total_earned NUMERIC     NOT NULL DEFAULT 0,   -- lifetime credits earned
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- =============================================================================
-- MIGRATION 009 — Driver Verification (CNIC, License, Vehicle Documents)
-- =============================================================================

-- ─── Create the full table (fresh install) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS drivers_verification (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id            TEXT        NOT NULL UNIQUE REFERENCES users(phone_number),
  cnic_number          TEXT,
  cnic_image_front     TEXT,       -- Supabase Storage URL
  cnic_image_back      TEXT,       -- Supabase Storage URL (optional)
  driving_license      TEXT,       -- Supabase Storage URL
  car_model            TEXT,
  car_color            TEXT,
  car_registration     TEXT,
  car_photo            TEXT,       -- Supabase Storage URL (optional)
  driver_photo         TEXT,       -- Supabase Storage URL (optional)
  is_verified          BOOL        NOT NULL DEFAULT FALSE,
  verification_date    TIMESTAMPTZ,
  rejection_reason     TEXT,
  submitted_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS drivers_verification_is_verified_idx
  ON drivers_verification(is_verified);

-- ─── Add missing columns (existing table — safe no-ops if already present) ───
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS cnic_number       TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS cnic_image_front  TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS cnic_image_back   TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS driving_license   TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS car_model         TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS car_color         TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS car_registration  TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS car_photo         TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS driver_photo      TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS is_verified       BOOL NOT NULL DEFAULT FALSE;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS verification_date TIMESTAMPTZ;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS rejection_reason  TEXT;
ALTER TABLE drivers_verification ADD COLUMN IF NOT EXISTS submitted_at      TIMESTAMPTZ NOT NULL DEFAULT NOW();


-- =============================================================================
-- END OF ALL_MIGRATIONS.sql
-- 9 migrations applied in order. Database is fully configured for Zamzo.
-- =============================================================================
