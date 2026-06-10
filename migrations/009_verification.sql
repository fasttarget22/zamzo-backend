-- Migration 009: Driver Verification System
-- Full document-based verification: CNIC, driving license, vehicle details.
-- If the table already exists from schema.sql (simplified form), run the
-- ALTER TABLE statements below to add the missing columns.

-- Option A: fresh setup — create full table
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

CREATE INDEX IF NOT EXISTS drivers_verification_is_verified_idx ON drivers_verification(is_verified);

-- Option B: existing table — add missing columns (safe to run on both old and new)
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
