-- Migration 008: Referral System
-- Three tables: referral_codes (unique code per user), referrals (who referred whom),
-- referral_credits (PKR balance earned through referrals).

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
