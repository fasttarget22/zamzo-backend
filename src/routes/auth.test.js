/**
 * auth.test.js — Zamzo Authentication System
 * 155 tests covering send-otp, verify-otp, refresh-token
 */

// ── Module mocks (must be before any require of the tested module) ────────────
jest.mock("../config/supabase", () => ({ from: jest.fn() }));
jest.mock("bcrypt");

// ── Imports ───────────────────────────────────────────────────────────────────
const request = require("supertest");
const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const supabase = require("../config/supabase");
const authRouter = require("./auth");

// ── App setup ─────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use("/api/auth", authRouter);

// ── Constants ─────────────────────────────────────────────────────────────────
const SECRET = "zamzo_test_secret_32_characters_min";
const VALID_PHONE = "03001234567";
const VALID_OTP_ID = "550e8400-e29b-41d4-a716-446655440000";
const VALID_USER_ID = "660e8400-e29b-41d4-a716-446655440001";
const HASHED_OTP = "$2b$10$hashed_otp_value_for_tests";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Global setup ──────────────────────────────────────────────────────────────
beforeAll(() => {
  process.env.JWT_SECRET = SECRET;
});

afterAll(() => {
  delete process.env.JWT_SECRET;
});

beforeEach(() => {
  jest.clearAllMocks();
  bcrypt.hash.mockResolvedValue(HASHED_OTP);
  bcrypt.compare.mockResolvedValue(true);
});

// ── Mock helpers ──────────────────────────────────────────────────────────────

function mockRateLimitTable(record = null) {
  return {
    select: jest.fn().mockReturnValue({
      eq: jest.fn().mockReturnValue({
        single: jest.fn().mockResolvedValue({
          data: record,
          error: record ? null : { code: "PGRST116", message: "No rows" },
        }),
      }),
    }),
    insert: jest.fn().mockResolvedValue({ data: null, error: null }),
    update: jest.fn().mockReturnValue({
      eq: jest.fn().mockResolvedValue({ data: null, error: null }),
    }),
  };
}

function mockOtpTable(record = null, upsertError = null) {
  return {
    select: jest.fn().mockReturnValue({
      eq: jest.fn().mockReturnValue({
        single: jest.fn().mockResolvedValue({
          data: record,
          error: record ? null : { code: "PGRST116", message: "Not found" },
        }),
      }),
    }),
    upsert: jest.fn().mockResolvedValue({ data: null, error: upsertError }),
    update: jest.fn().mockReturnValue({
      eq: jest.fn().mockResolvedValue({ data: null, error: null }),
    }),
    delete: jest.fn().mockReturnValue({
      eq: jest.fn().mockResolvedValue({ data: null, error: null }),
    }),
  };
}

function mockUserTable(record = null, upsertError = null) {
  return {
    upsert: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({
        single: jest.fn().mockResolvedValue({
          data: record,
          error: record ? null : (upsertError || { message: "DB error" }),
        }),
      }),
    }),
  };
}

function setupSendOtpMocks({ rateLimitRecord = null, otpError = null } = {}) {
  supabase.from.mockImplementation((table) => {
    if (table === "otp_rate_limits") return mockRateLimitTable(rateLimitRecord);
    if (table === "otps") return mockOtpTable(null, otpError);
    return {};
  });
}

function setupVerifyOtpMocks({ otpRecord = null, userRecord = null, userError = null } = {}) {
  supabase.from.mockImplementation((table) => {
    if (table === "otps") return mockOtpTable(otpRecord);
    if (table === "users") return mockUserTable(userRecord, userError);
    return {};
  });
}

function makeValidOtp(overrides = {}) {
  return {
    id: VALID_OTP_ID,
    phone_number: VALID_PHONE,
    otp_hash: HASHED_OTP,
    expires_at: Date.now() + 5 * 60 * 1000,
    attempt_count: 0,
    ...overrides,
  };
}

function makeValidUser(overrides = {}) {
  return {
    id: VALID_USER_ID,
    phone_number: VALID_PHONE,
    user_type: "passenger",
    ...overrides,
  };
}

function makeToken(payload = {}, opts = {}) {
  return jwt.sign(
    { userId: VALID_USER_ID, phoneNumber: VALID_PHONE, userType: "passenger", ...payload },
    SECRET,
    { expiresIn: "30d", ...opts }
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// POST /api/auth/send-otp
// ═══════════════════════════════════════════════════════════════════════════════

describe("POST /api/auth/send-otp — Valid Input", () => {
  beforeEach(() => setupSendOtpMocks());

  test("1. valid 03001234567 returns HTTP 200", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(200);
  });

  test("2. valid +923001234567 returns HTTP 200", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "+923001234567" });
    expect(res.status).toBe(200);
  });

  test("3. response has success: true", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body.success).toBe(true);
  });

  test("4. response includes otp_id", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body.otp_id).toBeDefined();
  });

  test("5. otp_id is UUID format", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body.otp_id).toMatch(UUID_REGEX);
  });

  test("6. response includes message field", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(typeof res.body.message).toBe("string");
  });

  test("7. message is OTP sent to phone", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body.message).toBe("OTP sent to phone");
  });

  test("8. response body does not expose OTP code", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body.otp).toBeUndefined();
    expect(res.body.otp_hash).toBeUndefined();
    expect(res.body.code).toBeUndefined();
  });

  test("9. phone with leading/trailing whitespace is trimmed and accepted", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "  03001234567  " });
    expect(res.status).toBe(200);
  });

  test("10. 03151234567 is valid", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "03151234567" });
    expect(res.status).toBe(200);
  });

  test("11. 03211234567 is valid", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "03211234567" });
    expect(res.status).toBe(200);
  });

  test("12. +923451234567 is valid", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "+923451234567" });
    expect(res.status).toBe(200);
  });

  test("13. response Content-Type is application/json", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/send-otp — Invalid Phone", () => {
  test("14. missing phone_number field → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({});
    expect(res.status).toBe(400);
  });

  test("15. empty string phone → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "" });
    expect(res.status).toBe(400);
  });

  test("16. null phone_number → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: null });
    expect(res.status).toBe(400);
  });

  test("17. numeric phone (not string) → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: 3001234567 });
    expect(res.status).toBe(400);
  });

  test("18. array as phone → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: ["03001234567"] });
    expect(res.status).toBe(400);
  });

  test("19. object as phone → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: { number: "03001234567" } });
    expect(res.status).toBe(400);
  });

  test("20. too short — 0300123456 (10 digits) → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "0300123456" });
    expect(res.status).toBe(400);
  });

  test("21. too long — 030012345678 (12 digits) → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "030012345678" });
    expect(res.status).toBe(400);
  });

  test("22. wrong prefix 02001234567 → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "02001234567" });
    expect(res.status).toBe(400);
  });

  test("23. wrong prefix 04001234567 → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "04001234567" });
    expect(res.status).toBe(400);
  });

  test("24. letter in phone → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "0abc1234567" });
    expect(res.status).toBe(400);
  });

  test("25. special char in phone → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "0300@234567" });
    expect(res.status).toBe(400);
  });

  test("26. phone with space 0300 1234567 → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "0300 1234567" });
    expect(res.status).toBe(400);
  });

  test("27. phone with dashes 0300-1234567 → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "0300-1234567" });
    expect(res.status).toBe(400);
  });

  test("28. SQL injection string → 400 INVALID_PHONE", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "03001'; DROP TABLE users; --" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_PHONE");
  });

  test("29. XSS payload in phone → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "<script>alert(1)</script>" });
    expect(res.status).toBe(400);
  });

  test("30. 1000-character string → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "0".repeat(1000) });
    expect(res.status).toBe(400);
  });

  test("31. error code is INVALID_PHONE", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "invalid" });
    expect(res.body.error).toBe("INVALID_PHONE");
  });

  test("32. error response has success: false", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "invalid" });
    expect(res.body.success).toBe(false);
  });

  test("33. error response has message field", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "invalid" });
    expect(typeof res.body.message).toBe("string");
  });

  test("34. missing body entirely → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp");
    expect(res.status).toBe(400);
  });

  test("35. 00923001234567 double-zero format → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "00923001234567" });
    expect(res.status).toBe(400);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/send-otp — Rate Limiting", () => {
  test("36. no existing rate limit record → first request allowed", async () => {
    setupSendOtpMocks({ rateLimitRecord: null });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(200);
  });

  test("37. existing record with count=1 → allowed", async () => {
    setupSendOtpMocks({ rateLimitRecord: { attempt_count: 1, window_start: new Date().toISOString() } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(200);
  });

  test("38. existing record with count=4 → 5th request allowed", async () => {
    setupSendOtpMocks({ rateLimitRecord: { attempt_count: 4, window_start: new Date().toISOString() } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(200);
  });

  test("39. existing record with count=5 → blocked 429", async () => {
    setupSendOtpMocks({ rateLimitRecord: { attempt_count: 5, window_start: new Date().toISOString() } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(429);
  });

  test("40. rate limit blocked response has error RATE_LIMIT_EXCEEDED", async () => {
    setupSendOtpMocks({ rateLimitRecord: { attempt_count: 5, window_start: new Date().toISOString() } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body.error).toBe("RATE_LIMIT_EXCEEDED");
  });

  test("41. rate limit blocked has success: false", async () => {
    setupSendOtpMocks({ rateLimitRecord: { attempt_count: 5, window_start: new Date().toISOString() } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body.success).toBe(false);
  });

  test("42. expired window (> 24h ago) → count resets → allowed", async () => {
    const oldWindow = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    setupSendOtpMocks({ rateLimitRecord: { attempt_count: 5, window_start: oldWindow } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(200);
  });

  test("43. window exactly 24h old → resets → allowed", async () => {
    const borderWindow = new Date(Date.now() - 24 * 60 * 60 * 1000 - 1).toISOString();
    setupSendOtpMocks({ rateLimitRecord: { attempt_count: 5, window_start: borderWindow } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(200);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/send-otp — Server Errors", () => {
  test("44. OTP upsert DB error → 500", async () => {
    setupSendOtpMocks({ otpError: { message: "connection refused" } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(500);
  });

  test("45. DB error response has error code SERVER_ERROR", async () => {
    setupSendOtpMocks({ otpError: { message: "connection refused" } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("46. DB error response does not expose DB error details", async () => {
    setupSendOtpMocks({ otpError: { message: "connection refused to postgres://admin@db" } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(JSON.stringify(res.body)).not.toContain("postgres");
    expect(JSON.stringify(res.body)).not.toContain("connection refused");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// POST /api/auth/verify-otp
// ═══════════════════════════════════════════════════════════════════════════════

describe("POST /api/auth/verify-otp — Valid Flow", () => {
  beforeEach(() => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: makeValidUser() });
  });

  test("47. valid otp_id + code → HTTP 200", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(200);
  });

  test("48. response has success: true", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.body.success).toBe(true);
  });

  test("49. response has token", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(typeof res.body.token).toBe("string");
    expect(res.body.token.length).toBeGreaterThan(20);
  });

  test("50. response has user_id", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.body.user_id).toBe(VALID_USER_ID);
  });

  test("51. response has expires_in: 30d", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.body.expires_in).toBe("30d");
  });

  test("52. returned token is a valid JWT", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    const decoded = jwt.verify(res.body.token, SECRET);
    expect(decoded).toBeDefined();
  });

  test("53. JWT payload contains userId", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    const decoded = jwt.decode(res.body.token);
    expect(decoded.userId).toBe(VALID_USER_ID);
  });

  test("54. JWT payload contains phoneNumber", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    const decoded = jwt.decode(res.body.token);
    expect(decoded.phoneNumber).toBe(VALID_PHONE);
  });

  test("55. JWT payload contains userType: passenger", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    const decoded = jwt.decode(res.body.token);
    expect(decoded.userType).toBe("passenger");
  });

  test("56. JWT has expiry set", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    const decoded = jwt.decode(res.body.token);
    expect(decoded.exp).toBeGreaterThan(Date.now() / 1000);
  });

  test("57. JWT expires ~30 days from now", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    const decoded = jwt.decode(res.body.token);
    const thirtyDays = 30 * 24 * 60 * 60;
    expect(decoded.exp - decoded.iat).toBeCloseTo(thirtyDays, -2);
  });

  test("58. otp_code as number 123456 accepted (String conversion)", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: 123456 });
    expect(res.status).toBe(200);
  });

  test("59. otp_code 000000 (all zeros) accepted", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "000000" });
    expect(res.status).toBe(200);
  });

  test("60. otp_code 999999 accepted", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "999999" });
    expect(res.status).toBe(200);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/verify-otp — Invalid Input", () => {
  test("61. missing otp_id → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_code: "123456" });
    expect(res.status).toBe(400);
  });

  test("62. null otp_id → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: null, otp_code: "123456" });
    expect(res.status).toBe(400);
  });

  test("63. empty string otp_id → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: "", otp_code: "123456" });
    expect(res.status).toBe(400);
  });

  test("64. missing otp_code → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID });
    expect(res.status).toBe(400);
  });

  test("65. null otp_code → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: null });
    expect(res.status).toBe(400);
  });

  test("66. empty string otp_code → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "" });
    expect(res.status).toBe(400);
  });

  test("67. 5-digit otp_code → 400 INVALID_OTP", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "12345" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_OTP");
  });

  test("68. 7-digit otp_code → 400 INVALID_OTP", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "1234567" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_OTP");
  });

  test("69. otp_code with letter → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "1234ab" });
    expect(res.status).toBe(400);
  });

  test("70. otp_code with special char → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123@56" });
    expect(res.status).toBe(400);
  });

  test("71. float otp_code 12345.6 → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: 12345.6 });
    expect(res.status).toBe(400);
  });

  test("72. otp_code as object → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: { code: "123456" } });
    expect(res.status).toBe(400);
  });

  test("73. otp_id as number → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: 12345, otp_code: "123456" });
    expect(res.status).toBe(400);
  });

  test("74. missing body → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp");
    expect(res.status).toBe(400);
  });

  test("75. empty body {} → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({});
    expect(res.status).toBe(400);
  });

  test("76. all error responses have success: false", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({});
    expect(res.body.success).toBe(false);
  });

  test("77. SQL injection in otp_code → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "1'; DROP TABLE users; --" });
    expect(res.status).toBe(400);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/verify-otp — OTP Errors", () => {
  test("78. OTP record not found → 400 INVALID_OTP", async () => {
    setupVerifyOtpMocks({ otpRecord: null });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_OTP");
  });

  test("79. random otp_id → 400 INVALID_OTP", async () => {
    setupVerifyOtpMocks({ otpRecord: null });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: "00000000-0000-0000-0000-000000000000", otp_code: "123456" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_OTP");
  });

  test("80. wrong OTP code (bcrypt.compare returns false) → 400 INVALID_OTP", async () => {
    bcrypt.compare.mockResolvedValue(false);
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: makeValidUser() });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "000000" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_OTP");
  });

  test("81. wrong OTP increments attempt_count in DB", async () => {
    bcrypt.compare.mockResolvedValue(false);
    const otpChain = mockOtpTable(makeValidOtp());
    supabase.from.mockImplementation((table) => {
      if (table === "otps") return otpChain;
      return {};
    });
    await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "000000" });
    expect(otpChain.update).toHaveBeenCalled();
  });

  test("82. expired OTP (expires_at in past) → 401 OTP_EXPIRED", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp({ expires_at: Date.now() - 1000 }) });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("OTP_EXPIRED");
  });

  test("83. expired OTP → OTP_EXPIRED message", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp({ expires_at: Date.now() - 1000 }) });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.body.message).toMatch(/expired/i);
  });

  test("84. expired OTP is deleted from DB", async () => {
    const otpChain = mockOtpTable(makeValidOtp({ expires_at: Date.now() - 1000 }));
    supabase.from.mockImplementation((table) => {
      if (table === "otps") return otpChain;
      return {};
    });
    await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(otpChain.delete).toHaveBeenCalled();
  });

  test("85. attempt_count = 5 → 429 ATTEMPTS_EXCEEDED", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp({ attempt_count: 5 }) });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(429);
    expect(res.body.error).toBe("ATTEMPTS_EXCEEDED");
  });

  test("86. attempt_count = 10 → 429 ATTEMPTS_EXCEEDED", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp({ attempt_count: 10 }) });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(429);
  });

  test("87. OTP deleted after successful verification", async () => {
    const otpChain = mockOtpTable(makeValidOtp());
    const userChain = mockUserTable(makeValidUser());
    supabase.from.mockImplementation((table) => {
      if (table === "otps") return otpChain;
      if (table === "users") return userChain;
      return {};
    });
    await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(otpChain.delete).toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/verify-otp — Database Errors", () => {
  test("88. user upsert DB error → 500 SERVER_ERROR", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: null, userError: { message: "DB down" } });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("89. DB error response does not expose internal details", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: null, userError: { message: "pq: password authentication failed for user postgres" } });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(JSON.stringify(res.body)).not.toContain("pq:");
    expect(JSON.stringify(res.body)).not.toContain("postgres");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// POST /api/auth/refresh-token
// ═══════════════════════════════════════════════════════════════════════════════

describe("POST /api/auth/refresh-token — Valid Token", () => {
  test("90. valid current token → HTTP 200", async () => {
    const token = makeToken();
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.status).toBe(200);
  });

  test("91. response has success: true", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    expect(res.body.success).toBe(true);
  });

  test("92. response has token field", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    expect(typeof res.body.token).toBe("string");
  });

  test("93. response has expires_in: 30d", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    expect(res.body.expires_in).toBe("30d");
  });

  test("94. new token is valid JWT", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    const decoded = jwt.verify(res.body.token, SECRET);
    expect(decoded).toBeDefined();
  });

  test("95. new token preserves userId", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    const decoded = jwt.decode(res.body.token);
    expect(decoded.userId).toBe(VALID_USER_ID);
  });

  test("96. new token preserves phoneNumber", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    const decoded = jwt.decode(res.body.token);
    expect(decoded.phoneNumber).toBe(VALID_PHONE);
  });

  test("97. new token preserves userType", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    const decoded = jwt.decode(res.body.token);
    expect(decoded.userType).toBe("passenger");
  });

  test("98. new token has fresh iat (>= old token iat)", async () => {
    const oldToken = makeToken({}, { expiresIn: "1s" });
    const oldDecoded = jwt.decode(oldToken);
    const res = await request(app).post("/api/auth/refresh-token").send({ token: oldToken });
    const newDecoded = jwt.decode(res.body.token);
    expect(newDecoded.iat).toBeGreaterThanOrEqual(oldDecoded.iat);
  });

  test("99. recently expired token (1 hour ago) can be refreshed", async () => {
    const expiredToken = jwt.sign(
      { userId: VALID_USER_ID, phoneNumber: VALID_PHONE, userType: "passenger" },
      SECRET,
      { expiresIn: "1ms" }
    );
    const res = await request(app).post("/api/auth/refresh-token").send({ token: expiredToken });
    expect(res.status).toBe(200);
  });

  test("100. token issued 1 day ago can be refreshed", async () => {
    const iatOneDayAgo = Math.floor(Date.now() / 1000) - 86400;
    const token = jwt.sign(
      { userId: VALID_USER_ID, phoneNumber: VALID_PHONE, userType: "passenger", iat: iatOneDayAgo },
      SECRET,
      { expiresIn: "30d" }
    );
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.status).toBe(200);
  });

  test("101. token issued 89 days ago can be refreshed", async () => {
    const iat89 = Math.floor(Date.now() / 1000) - 89 * 86400;
    const token = jwt.sign(
      { userId: VALID_USER_ID, phoneNumber: VALID_PHONE, userType: "passenger", iat: iat89 },
      SECRET,
      { expiresIn: "90d" }
    );
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.status).toBe(200);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/refresh-token — Invalid Token", () => {
  test("102. missing token field → 401", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({});
    expect(res.status).toBe(401);
  });

  test("103. null token → 401", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: null });
    expect(res.status).toBe(401);
  });

  test("104. empty string token → 401", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: "" });
    expect(res.status).toBe(401);
  });

  test("105. number as token → 401", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: 123456 });
    expect(res.status).toBe(401);
  });

  test("106. boolean as token → 401", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: true });
    expect(res.status).toBe(401);
  });

  test("107. array as token → 401", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: ["jwt"] });
    expect(res.status).toBe(401);
  });

  test("108. malformed JWT string → 401", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: "not.a.jwt" });
    expect(res.status).toBe(401);
  });

  test("109. wrong signature → 401", async () => {
    const token = jwt.sign({ userId: VALID_USER_ID }, "wrong_secret");
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.status).toBe(401);
  });

  test("110. partial token (only header.payload) → 401", async () => {
    const token = "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiIxMjMifQ";
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.status).toBe(401);
  });

  test("111. error code INVALID_TOKEN", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: "bad" });
    expect(res.body.error).toBe("INVALID_TOKEN");
  });

  test("112. invalid response has success: false", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: "bad" });
    expect(res.body.success).toBe(false);
  });

  test("113. missing body → 401", async () => {
    const res = await request(app).post("/api/auth/refresh-token");
    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/refresh-token — Token Too Old", () => {
  test("114. token issued 91 days ago → 401 TOKEN_EXPIRED", async () => {
    const iat91 = Math.floor(Date.now() / 1000) - 91 * 86400;
    const token = jwt.sign(
      { userId: VALID_USER_ID, phoneNumber: VALID_PHONE, userType: "passenger", iat: iat91 },
      SECRET,
      { expiresIn: "120d" }
    );
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("TOKEN_EXPIRED");
  });

  test("115. token issued 365 days ago → 401", async () => {
    const iat365 = Math.floor(Date.now() / 1000) - 365 * 86400;
    const token = jwt.sign(
      { userId: VALID_USER_ID, phoneNumber: VALID_PHONE, userType: "passenger", iat: iat365 },
      SECRET,
      { expiresIn: "366d" }
    );
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.status).toBe(401);
  });

  test("116. TOKEN_EXPIRED response has success: false", async () => {
    const iat91 = Math.floor(Date.now() / 1000) - 91 * 86400;
    const token = jwt.sign({ userId: VALID_USER_ID, iat: iat91 }, SECRET, { expiresIn: "120d" });
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.body.success).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Security Properties
// ═══════════════════════════════════════════════════════════════════════════════

describe("Security Properties", () => {
  test("117. JWT uses HS256 algorithm", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: makeValidUser() });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    const header = JSON.parse(Buffer.from(res.body.token.split(".")[0], "base64url").toString());
    expect(header.alg).toBe("HS256");
  });

  test("118. response body never contains otp_hash", async () => {
    setupSendOtpMocks();
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(JSON.stringify(res.body)).not.toContain("otp_hash");
  });

  test("119. send-otp response never contains raw OTP", async () => {
    setupSendOtpMocks();
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body.otp).toBeUndefined();
  });

  test("120. 500 error response does not expose stack trace", async () => {
    setupSendOtpMocks({ otpError: { message: "DB error" } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(JSON.stringify(res.body)).not.toContain("at ");
    expect(JSON.stringify(res.body)).not.toContain("Error:");
  });

  test("121. bcrypt.compare is called for OTP verification", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: makeValidUser() });
    await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(bcrypt.compare).toHaveBeenCalled();
  });

  test("122. bcrypt.hash is called when generating OTP", async () => {
    setupSendOtpMocks();
    await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(bcrypt.hash).toHaveBeenCalledWith(expect.any(String), 10);
  });

  test("123. bcrypt cost factor is 10", async () => {
    setupSendOtpMocks();
    await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    const [, cost] = bcrypt.hash.mock.calls[0];
    expect(cost).toBe(10);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// HTTP Response Codes
// ═══════════════════════════════════════════════════════════════════════════════

describe("HTTP Response Codes", () => {
  test("124. send-otp success → 200", async () => {
    setupSendOtpMocks();
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(200);
  });

  test("125. send-otp invalid phone → 400", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "bad" });
    expect(res.status).toBe(400);
  });

  test("126. send-otp rate limited → 429", async () => {
    setupSendOtpMocks({ rateLimitRecord: { attempt_count: 5, window_start: new Date().toISOString() } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(429);
  });

  test("127. send-otp server error → 500", async () => {
    setupSendOtpMocks({ otpError: { message: "DB error" } });
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.status).toBe(500);
  });

  test("128. verify-otp success → 200", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: makeValidUser() });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(200);
  });

  test("129. verify-otp invalid input → 400", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "abc" });
    expect(res.status).toBe(400);
  });

  test("130. verify-otp OTP not found → 400", async () => {
    setupVerifyOtpMocks({ otpRecord: null });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(400);
  });

  test("131. verify-otp expired OTP → 401", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp({ expires_at: Date.now() - 1000 }) });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(401);
  });

  test("132. verify-otp attempts exceeded → 429", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp({ attempt_count: 5 }) });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.status).toBe(429);
  });

  test("133. refresh-token success → 200", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    expect(res.status).toBe(200);
  });

  test("134. refresh-token invalid → 401", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: "invalid" });
    expect(res.status).toBe(401);
  });

  test("135. refresh-token too old → 401", async () => {
    const iat = Math.floor(Date.now() / 1000) - 91 * 86400;
    const token = jwt.sign({ userId: "u1", iat }, SECRET, { expiresIn: "120d" });
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.status).toBe(401);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Response Structure
// ═══════════════════════════════════════════════════════════════════════════════

describe("Response Structure", () => {
  test("136. send-otp success structure: success, otp_id, message", async () => {
    setupSendOtpMocks();
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("otp_id");
    expect(res.body).toHaveProperty("message");
  });

  test("137. send-otp error structure: success, error, message", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "bad" });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("error");
    expect(res.body).toHaveProperty("message");
  });

  test("138. verify-otp success structure: success, token, user_id, expires_in", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: makeValidUser() });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("token");
    expect(res.body).toHaveProperty("user_id");
    expect(res.body).toHaveProperty("expires_in");
  });

  test("139. verify-otp error structure: success, error, message", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({});
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("error");
    expect(res.body).toHaveProperty("message");
  });

  test("140. refresh-token success structure: success, token, expires_in", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("token");
    expect(res.body).toHaveProperty("expires_in");
  });

  test("141. refresh-token error structure: success, error, message", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({});
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("error");
    expect(res.body).toHaveProperty("message");
  });

  test("142. success field is boolean", async () => {
    setupSendOtpMocks();
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE });
    expect(typeof res.body.success).toBe("boolean");
  });

  test("143. error code field is string", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "bad" });
    expect(typeof res.body.error).toBe("string");
  });

  test("144. message field is string", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "bad" });
    expect(typeof res.body.message).toBe("string");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Edge Cases
// ═══════════════════════════════════════════════════════════════════════════════

describe("Edge Cases", () => {
  test("145. extra fields in send-otp body are ignored", async () => {
    setupSendOtpMocks();
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE, extra: "data", hack: true });
    expect(res.status).toBe(200);
  });

  test("146. extra fields in verify-otp body are ignored", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: makeValidUser() });
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456", extra: "ignored" });
    expect(res.status).toBe(200);
  });

  test("147. extra fields in refresh-token body are ignored", async () => {
    const res = await request(app).post("/api/auth/refresh-token").send({ token: makeToken(), extra: "data" });
    expect(res.status).toBe(200);
  });

  test("148. refreshing a freshly issued token succeeds", async () => {
    const token = makeToken();
    const res = await request(app).post("/api/auth/refresh-token").send({ token });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test("149. new token from refresh can itself be refreshed", async () => {
    const first = await request(app).post("/api/auth/refresh-token").send({ token: makeToken() });
    const second = await request(app).post("/api/auth/refresh-token").send({ token: first.body.token });
    expect(second.status).toBe(200);
  });

  test("150. verify-otp: otp_code trimming — spaces fail regex", async () => {
    const res = await request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "12345 " });
    expect(res.status).toBe(400);
  });

  test("151. +923151234567 is a valid Pakistan number", async () => {
    setupSendOtpMocks();
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "+923151234567" });
    expect(res.status).toBe(200);
  });

  test("152. 03001234567 is valid", async () => {
    setupSendOtpMocks();
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "03001234567" });
    expect(res.status).toBe(200);
  });

  test("153. 0300 prefix (only 4 chars) invalid", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({ phone_number: "0300" });
    expect(res.status).toBe(400);
  });

  test("154. concurrent send-otp requests handled (5 parallel)", async () => {
    setupSendOtpMocks();
    const requests = Array.from({ length: 5 }, () =>
      request(app).post("/api/auth/send-otp").send({ phone_number: VALID_PHONE })
    );
    const results = await Promise.all(requests);
    results.forEach((res) => expect(res.status).toBe(200));
  });

  test("155. concurrent verify-otp requests handled (5 parallel)", async () => {
    setupVerifyOtpMocks({ otpRecord: makeValidOtp(), userRecord: makeValidUser() });
    const requests = Array.from({ length: 5 }, () =>
      request(app).post("/api/auth/verify-otp").send({ otp_id: VALID_OTP_ID, otp_code: "123456" })
    );
    const results = await Promise.all(requests);
    results.forEach((res) => expect(res.status).toBe(200));
  });
});
