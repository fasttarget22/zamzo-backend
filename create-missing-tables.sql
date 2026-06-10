-- Run this in your Supabase Dashboard → SQL Editor
-- These 4 tables are missing from the project schema

CREATE TABLE IF NOT EXISTS otps (
  phone_number TEXT    PRIMARY KEY,
  otp          TEXT    NOT NULL,
  expires_at   BIGINT  NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_records (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id    TEXT        NOT NULL REFERENCES users(phone_number),
  amount       NUMERIC     NOT NULL,
  payment_date DATE        NOT NULL,
  recorded_by  TEXT        REFERENCES users(phone_number),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS share_rides (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id       TEXT        NOT NULL REFERENCES users(phone_number),
  origin          JSONB       NOT NULL,
  destination     JSONB       NOT NULL,
  departure_time  TIMESTAMPTZ NOT NULL,
  total_seats     INT         NOT NULL,
  available_seats INT         NOT NULL,
  price_per_seat  NUMERIC     NOT NULL,
  status          TEXT        NOT NULL DEFAULT 'open',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS share_rides_departure_idx ON share_rides(departure_time);

CREATE TABLE IF NOT EXISTS share_ride_passengers (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  share_ride_id UUID        NOT NULL REFERENCES share_rides(id),
  passenger_id  TEXT        NOT NULL REFERENCES users(phone_number),
  status        TEXT        NOT NULL DEFAULT 'confirmed',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (share_ride_id, passenger_id)
);
