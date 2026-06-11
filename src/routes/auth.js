const router = require("express").Router();
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const { randomUUID, createHash, timingSafeEqual } = require("crypto");
const supabase = require("../config/supabase");

const BCRYPT_COST = 10;
const OTP_EXPIRY_MS = 10 * 60 * 1000;       // 10 minutes
const MAX_VERIFY_ATTEMPTS = 5;               // wrong attempts before lockout
const RATE_LIMIT_MAX = 5;                    // OTP sends per window
const RATE_LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000;
const JWT_EXPIRY = "30d";
const REFRESH_GRACE_MS = 90 * 24 * 60 * 60 * 1000; // max age for refresh

function isValidPakistanPhone(phone) {
  return /^(03\d{9}|\+923\d{9})$/.test(phone);
}

function jwtSecret() {
  return process.env.JWT_SECRET;
}

// Checks & updates the per-phone rate limit. Returns { allowed: boolean }.
async function checkRateLimit(phone) {
  const { data } = await supabase
    .from("otp_rate_limits")
    .select("attempt_count, window_start")
    .eq("phone_number", phone)
    .single();

  if (!data) {
    await supabase.from("otp_rate_limits").insert({
      phone_number: phone,
      attempt_count: 1,
      window_start: new Date().toISOString(),
    });
    return { allowed: true };
  }

  const elapsed = Date.now() - new Date(data.window_start).getTime();

  if (elapsed >= RATE_LIMIT_WINDOW_MS) {
    await supabase
      .from("otp_rate_limits")
      .update({ attempt_count: 1, window_start: new Date().toISOString() })
      .eq("phone_number", phone);
    return { allowed: true };
  }

  if (data.attempt_count >= RATE_LIMIT_MAX) {
    return { allowed: false };
  }

  await supabase
    .from("otp_rate_limits")
    .update({ attempt_count: data.attempt_count + 1 })
    .eq("phone_number", phone);
  return { allowed: true };
}

// POST /api/auth/send-otp
router.post("/send-otp", async (req, res) => {
  try {
    const raw = req.body?.phone_number;
    if (!raw || typeof raw !== "string") {
      return res.status(400).json({
        success: false,
        error: "INVALID_PHONE",
        message: "Phone number is required",
      });
    }

    const phone = raw.trim();
    if (!isValidPakistanPhone(phone)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_PHONE",
        message: "Use Pakistan format: 03XXXXXXXXX or +923XXXXXXXXX",
      });
    }

    const rl = await checkRateLimit(phone);
    if (!rl.allowed) {
      return res.status(429).json({
        success: false,
        error: "RATE_LIMIT_EXCEEDED",
        message: "Max 5 OTP requests per 24 hours. Try again later.",
      });
    }

    const otp = String(Math.floor(100000 + Math.random() * 900000));
    const otpHash = await bcrypt.hash(otp, BCRYPT_COST);
    const otpId = randomUUID();

    const { error: otpError } = await supabase.from("otps").upsert(
      {
        id: otpId,
        phone_number: phone,
        otp_hash: otpHash,
        expires_at: Date.now() + OTP_EXPIRY_MS,
        attempt_count: 0,
      },
      { onConflict: "phone_number" }
    );

    if (otpError) {
      console.error("[AUTH] OTP store error:", otpError.message);
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to send OTP",
      });
    }

    // Replace with real SMS gateway in production (Twilio / Jazz / Ufone API)
    console.log(`[SMS] OTP for ${phone}: ${otp}`);

    res.json({ success: true, otp_id: otpId, message: "OTP sent to phone" });
  } catch (err) {
    console.error("[AUTH] send-otp:", err.message);
    res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "Internal server error",
    });
  }
});

// POST /api/auth/verify-otp
router.post("/verify-otp", async (req, res) => {
  try {
    const { otp_id, otp_code } = req.body || {};

    if (!otp_id || typeof otp_id !== "string") {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "otp_id is required",
      });
    }
    if (otp_code === undefined || otp_code === null || otp_code === "") {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "otp_code is required",
      });
    }
    if (!/^\d{6}$/.test(String(otp_code))) {
      return res.status(400).json({
        success: false,
        error: "INVALID_OTP",
        message: "OTP must be exactly 6 digits",
      });
    }

    const { data: record, error: fetchError } = await supabase
      .from("otps")
      .select("id, phone_number, otp_hash, expires_at, attempt_count")
      .eq("id", otp_id)
      .single();

    if (fetchError || !record) {
      return res.status(400).json({
        success: false,
        error: "INVALID_OTP",
        message: "OTP not found",
      });
    }

    if (record.attempt_count >= MAX_VERIFY_ATTEMPTS) {
      return res.status(429).json({
        success: false,
        error: "ATTEMPTS_EXCEEDED",
        message: "Too many failed OTP attempts",
      });
    }

    if (Date.now() > record.expires_at) {
      await supabase.from("otps").delete().eq("id", otp_id);
      return res.status(401).json({
        success: false,
        error: "OTP_EXPIRED",
        message: "OTP has expired. Request a new one.",
      });
    }

    const valid = await bcrypt.compare(String(otp_code), record.otp_hash);
    if (!valid) {
      await supabase
        .from("otps")
        .update({ attempt_count: record.attempt_count + 1 })
        .eq("id", otp_id);
      return res.status(400).json({
        success: false,
        error: "INVALID_OTP",
        message: "Invalid OTP code",
      });
    }

    await supabase.from("otps").delete().eq("id", otp_id);

    const phone = record.phone_number;

    // Insert only if the user doesn't exist yet — never overwrite user_type
    // so that admin accounts stay admin after logging in.
    await supabase
      .from("users")
      .upsert({ phone_number: phone, user_type: "passenger" }, { onConflict: "phone_number", ignoreDuplicates: true });

    const { data: user, error: upsertError } = await supabase
      .from("users")
      .select("id, phone_number, user_type")
      .eq("phone_number", phone)
      .single();

    if (upsertError || !user) {
      console.error("[AUTH] User fetch:", upsertError?.message);
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to create user",
      });
    }

    const token = jwt.sign(
      { userId: user.id, phoneNumber: user.phone_number, userType: user.user_type },
      jwtSecret(),
      { expiresIn: JWT_EXPIRY }
    );

    res.json({ success: true, token, user_id: user.id, expires_in: JWT_EXPIRY });
  } catch (err) {
    console.error("[AUTH] verify-otp:", err.message);
    res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "Internal server error",
    });
  }
});

// POST /api/auth/refresh-token
router.post("/refresh-token", async (req, res) => {
  try {
    const { token } = req.body || {};
    if (!token || typeof token !== "string") {
      return res.status(401).json({
        success: false,
        error: "INVALID_TOKEN",
        message: "Token is required",
      });
    }

    let payload;
    try {
      payload = jwt.verify(token, jwtSecret(), { ignoreExpiration: true });
    } catch {
      return res.status(401).json({
        success: false,
        error: "INVALID_TOKEN",
        message: "Invalid token",
      });
    }

    const ageMs = Date.now() - (payload.iat || 0) * 1000;
    if (ageMs > REFRESH_GRACE_MS) {
      return res.status(401).json({
        success: false,
        error: "TOKEN_EXPIRED",
        message: "Token is too old to refresh",
      });
    }

    const newToken = jwt.sign(
      { userId: payload.userId, phoneNumber: payload.phoneNumber, userType: payload.userType },
      jwtSecret(),
      { expiresIn: JWT_EXPIRY }
    );

    res.json({ success: true, token: newToken, expires_in: JWT_EXPIRY });
  } catch (err) {
    console.error("[AUTH] refresh-token:", err.message);
    res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "Internal server error",
    });
  }
});

// POST /api/auth/test-driver-login — test phase, shared password from env
router.post("/test-driver-login", async (req, res) => {
  const { phone, password } = req.body || {};
  if (!phone || !password)
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "phone and password are required" });

  const testPass = process.env.TEST_DRIVER_PASSWORD;
  if (!testPass)
    return res.status(503).json({ success: false, error: "NOT_CONFIGURED", message: "Test driver login not configured" });

  const ha = createHash("sha256").update(String(password)).digest();
  const hb = createHash("sha256").update(String(testPass)).digest();
  if (!timingSafeEqual(ha, hb))
    return res.status(401).json({ success: false, error: "INVALID_CREDENTIALS", message: "Invalid phone or password" });

  const { data: user } = await supabase.from("users").select("id, phone_number, user_type").eq("phone_number", phone).single();
  if (!user || user.user_type !== "driver")
    return res.status(403).json({ success: false, error: "WRONG_ROLE", message: "No driver account found with this phone number" });

  const token = jwt.sign(
    { userId: user.id, phoneNumber: user.phone_number, userType: "driver" },
    jwtSecret(), { expiresIn: JWT_EXPIRY }
  );
  res.json({ success: true, token, user_id: user.id, phone: user.phone_number });
});

// POST /api/auth/test-passenger-login — test phase, shared password from env
router.post("/test-passenger-login", async (req, res) => {
  const { phone, password } = req.body || {};
  if (!phone || !password)
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "phone and password are required" });

  const testPass = process.env.TEST_PASSENGER_PASSWORD;
  if (!testPass)
    return res.status(503).json({ success: false, error: "NOT_CONFIGURED", message: "Test passenger login not configured" });

  const ha = createHash("sha256").update(String(password)).digest();
  const hb = createHash("sha256").update(String(testPass)).digest();
  if (!timingSafeEqual(ha, hb))
    return res.status(401).json({ success: false, error: "INVALID_CREDENTIALS", message: "Invalid phone or password" });

  const { data: user } = await supabase.from("users").select("id, phone_number, user_type").eq("phone_number", phone).single();
  if (!user)
    return res.status(403).json({ success: false, error: "USER_NOT_FOUND", message: "No account found with this phone number" });

  if (user.user_type === "driver")
    return res.status(403).json({ success: false, error: "WRONG_ROLE", message: "Use the driver dashboard to login" });

  const token = jwt.sign(
    { userId: user.id, phoneNumber: user.phone_number, userType: user.user_type },
    jwtSecret(), { expiresIn: JWT_EXPIRY }
  );
  res.json({ success: true, token, user_id: user.id, phone: user.phone_number });
});

module.exports = router;
