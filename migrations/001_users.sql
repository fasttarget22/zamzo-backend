-- Migration 001: Enhanced auth schema for Zamzo
-- Safe to run on existing databases (uses IF NOT EXISTS / ADD COLUMN IF NOT EXISTS)
-- Run in Supabase SQL Editor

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

-- ─── Full users table (reference / fresh install) ────────────────────────────
-- The running schema uses phone_number as PK; columns below are added above.
-- For a fresh install, the complete target shape is:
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

-- ─── Indexes ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_users_phone    ON users(phone_number);
CREATE INDEX IF NOT EXISTS idx_users_status   ON users(status) WHERE status IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_otps_phone     ON otps(phone_number);
CREATE INDEX IF NOT EXISTS idx_rl_phone       ON otp_rate_limits(phone_number);
CREATE INDEX IF NOT EXISTS idx_rl_window      ON otp_rate_limits(window_start);
