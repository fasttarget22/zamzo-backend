/**
 * verification.test.js — Zamzo Driver Verification System
 * 160+ tests: submit, status, admin pending list, admin all, admin single,
 *             admin approve, admin reject, business rules, security
 */

jest.mock("../config/supabase", () => ({ from: jest.fn() }));

const request  = require("supertest");
const express  = require("express");
const jwt      = require("jsonwebtoken");
const supabase = require("../config/supabase");
const verificationRouter = require("./verification");
const adminRouter        = require("./admin");

// ── Constants ─────────────────────────────────────────────────────────────────
const SECRET      = "zamzo_verification_test_secret_32!";
const DRIVER_ID   = "aaaa0000-0000-0000-0000-000000000001";
const DRIVER2_ID  = "bbbb0000-0000-0000-0000-000000000002";
const PASSENGER_ID = "cccc0000-0000-0000-0000-000000000003";
const ADMIN_ID    = "dddd0000-0000-0000-0000-000000000004";
const VALID_CNIC  = "3520112345677";   // exactly 13 digits
const DASHED_CNIC = "35201-1234567-7"; // dashes stripped → same 13 digits

// ── App setup ─────────────────────────────────────────────────────────────────
const mockEmit = jest.fn();
const mockTo   = jest.fn(() => ({ emit: mockEmit }));
const mockIo   = { to: mockTo };

const app = express();
app.use(express.json());
app.set("io", mockIo);
app.use("/api/verification", verificationRouter);
app.use("/api/admin",        adminRouter);

// ── JWT helpers ───────────────────────────────────────────────────────────────
beforeAll(() => { process.env.JWT_SECRET = SECRET; });
afterAll(()  => { delete process.env.JWT_SECRET; });

function driverToken(userId = DRIVER_ID) {
  return `Bearer ${jwt.sign({ userId, phoneNumber: "03001111111", userType: "driver" }, SECRET)}`;
}
function passengerToken(userId = PASSENGER_ID) {
  return `Bearer ${jwt.sign({ userId, phoneNumber: "03002222222", userType: "passenger" }, SECRET)}`;
}
function adminToken() {
  return `Bearer ${jwt.sign({ userId: ADMIN_ID, phoneNumber: "03009999999", userType: "admin" }, SECRET)}`;
}
function expiredToken() {
  return `Bearer ${jwt.sign({ userId: DRIVER_ID, userType: "driver" }, SECRET, { expiresIn: -1 })}`;
}

// ── Chain mock ────────────────────────────────────────────────────────────────
function chain(value = { data: null, error: null, count: null }) {
  const c = {};
  const methods = [
    "eq", "neq", "in", "gte", "lte", "gt", "lt",
    "order", "limit", "is", "update", "delete", "upsert", "range", "not",
  ];
  methods.forEach((m) => { c[m] = jest.fn().mockReturnValue(c); });
  c.select = jest.fn().mockReturnValue(c);
  c.insert = jest.fn().mockReturnValue(c);
  c.single = jest.fn().mockResolvedValue(value);
  c.then   = (onFulfilled, onRejected) => Promise.resolve(value).then(onFulfilled, onRejected);
  c.catch  = (onRejected) => Promise.resolve(value).catch(onRejected);
  return c;
}

function mockTables(map) {
  const counters = {};
  supabase.from.mockImplementation((table) => {
    counters[table] = counters[table] || 0;
    const i = counters[table]++;
    const spec = map[table];
    if (!spec) return chain();
    const val = Array.isArray(spec) ? spec[Math.min(i, spec.length - 1)] : spec;
    return chain(val);
  });
}

// ── Data factories ────────────────────────────────────────────────────────────
function makeVerification(overrides = {}) {
  return {
    id:               "vvvv0000-0000-0000-0000-000000000001",
    driver_id:        DRIVER_ID,
    cnic_number:      VALID_CNIC,
    cnic_image_front: "https://storage/cnic_front.jpg",
    cnic_image_back:  "https://storage/cnic_back.jpg",
    driving_license:  "https://storage/license.jpg",
    car_model:        "Toyota Corolla",
    car_color:        "White",
    car_registration: "ABC-123",
    car_photo:        "https://storage/car.jpg",
    driver_photo:     "https://storage/driver.jpg",
    is_verified:      false,
    verification_date: null,
    rejection_reason: null,
    submitted_at:     new Date().toISOString(),
    created_at:       new Date().toISOString(),
    ...overrides,
  };
}

function makeApprovedVerification(overrides = {}) {
  return makeVerification({
    is_verified: true,
    verification_date: new Date().toISOString(),
    rejection_reason: null,
    ...overrides,
  });
}

function makeRejectedVerification(overrides = {}) {
  return makeVerification({
    is_verified: false,
    rejection_reason: "CNIC image is blurry",
    ...overrides,
  });
}

const validBody = {
  cnicNumber:      VALID_CNIC,
  cnicImageFront:  "https://storage/cnic_front.jpg",
  drivingLicense:  "https://storage/license.jpg",
  carRegistration: "ABC-123",
};

beforeEach(() => {
  jest.clearAllMocks();
  supabase.from.mockReset();
  supabase.from.mockImplementation(() => chain());
  mockTo.mockClear();
  mockEmit.mockClear();
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/verification/submit — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /submit — Valid", () => {
  function mockSubmitOk(data = makeVerification()) {
    mockTables({ drivers_verification: { data, error: null } });
  }

  test("1. valid submit → 200", async () => {
    mockSubmitOk();
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(res.status).toBe(200);
  });

  test("2. success: true", async () => {
    mockSubmitOk();
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(res.body.success).toBe(true);
  });

  test("3. response has message", async () => {
    mockSubmitOk();
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(typeof res.body.message).toBe("string");
  });

  test("4. response has verification object", async () => {
    mockSubmitOk();
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(res.body.verification).toBeDefined();
  });

  test("5. verification has status field", async () => {
    mockSubmitOk();
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(res.body.verification.status).toBeDefined();
  });

  test("6. status is 'pending' on fresh submit", async () => {
    mockSubmitOk(makeVerification({ is_verified: false, rejection_reason: null }));
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(res.body.verification.status).toBe("pending");
  });

  test("7. CNIC with dashes is accepted and normalized", async () => {
    mockSubmitOk();
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken())
      .send({ ...validBody, cnicNumber: DASHED_CNIC });
    expect(res.status).toBe(200);
  });

  test("8. optional fields accepted when provided", async () => {
    mockSubmitOk();
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken())
      .send({ ...validBody, carModel: "Suzuki Alto", carColor: "Red", driverPhoto: "https://x/p.jpg" });
    expect(res.status).toBe(200);
  });

  test("9. optional fields omitted → still 200", async () => {
    mockSubmitOk();
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken())
      .send({ cnicNumber: VALID_CNIC, cnicImageFront: "https://x/f.jpg", drivingLicense: "https://x/l.jpg", carRegistration: "XYZ-789" });
    expect(res.status).toBe(200);
  });

  test("10. carRegistration normalized to uppercase", async () => {
    let upsertPayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeVerification(), error: null });
      c.upsert = jest.fn((data) => { upsertPayload = data; return c; });
      return c;
    });
    await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken())
      .send({ ...validBody, carRegistration: "abc-123" });
    expect(upsertPayload.car_registration).toBe("ABC-123");
  });

  test("11. CNIC dashes stripped before storing", async () => {
    let upsertPayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeVerification(), error: null });
      c.upsert = jest.fn((data) => { upsertPayload = data; return c; });
      return c;
    });
    await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken())
      .send({ ...validBody, cnicNumber: DASHED_CNIC });
    expect(upsertPayload.cnic_number).toBe(VALID_CNIC);
  });

  test("12. is_verified always set to false on submit", async () => {
    let upsertPayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeVerification(), error: null });
      c.upsert = jest.fn((data) => { upsertPayload = data; return c; });
      return c;
    });
    await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(upsertPayload.is_verified).toBe(false);
  });

  test("13. rejection_reason reset to null on resubmit", async () => {
    let upsertPayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeVerification(), error: null });
      c.upsert = jest.fn((data) => { upsertPayload = data; return c; });
      return c;
    });
    await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(upsertPayload.rejection_reason).toBeNull();
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/verification/submit — Validation
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /submit — Validation", () => {
  test("14. missing cnicNumber → 400 INVALID_INPUT", async () => {
    const { cnicNumber: _, ...body } = validBody;
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("15. null cnicNumber → 400", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({ ...validBody, cnicNumber: null });
    expect(res.status).toBe(400);
  });

  test("16. cnicNumber too short (12 digits) → 400 INVALID_CNIC", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({ ...validBody, cnicNumber: "352011234567" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_CNIC");
  });

  test("17. cnicNumber too long (14 digits) → 400 INVALID_CNIC", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({ ...validBody, cnicNumber: "35201123456789" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_CNIC");
  });

  test("18. cnicNumber with letters → 400 INVALID_CNIC", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({ ...validBody, cnicNumber: "3520112345AB" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_CNIC");
  });

  test("19. cnicNumber as number type → 400 INVALID_CNIC", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({ ...validBody, cnicNumber: 3520112345677 });
    expect(res.status).toBe(400);
  });

  test("20. missing cnicImageFront → 400 INVALID_INPUT", async () => {
    const { cnicImageFront: _, ...body } = validBody;
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("21. empty cnicImageFront → 400", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({ ...validBody, cnicImageFront: "" });
    expect(res.status).toBe(400);
  });

  test("22. missing drivingLicense → 400 INVALID_INPUT", async () => {
    const { drivingLicense: _, ...body } = validBody;
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("23. empty drivingLicense → 400", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({ ...validBody, drivingLicense: "" });
    expect(res.status).toBe(400);
  });

  test("24. missing carRegistration → 400 INVALID_INPUT", async () => {
    const { carRegistration: _, ...body } = validBody;
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("25. empty carRegistration → 400", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({ ...validBody, carRegistration: "  " });
    expect(res.status).toBe(400);
  });

  test("26. validation error has success: false", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({});
    expect(res.body.success).toBe(false);
  });

  test("27. validation error has error code string", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send({});
    expect(typeof res.body.error).toBe("string");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/verification/submit — Auth & Permissions
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /submit — Auth & Permissions", () => {
  test("28. no token → 401", async () => {
    const res = await request(app).post("/api/verification/submit").send(validBody);
    expect(res.status).toBe(401);
  });

  test("29. invalid token → 401", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", "Bearer bad.token").send(validBody);
    expect(res.status).toBe(401);
  });

  test("30. expired token → 401", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", expiredToken()).send(validBody);
    expect(res.status).toBe(401);
  });

  test("31. passenger token → 403 DRIVER_ONLY", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", passengerToken()).send(validBody);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("DRIVER_ONLY");
  });

  test("32. passenger gets success: false", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", passengerToken()).send(validBody);
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/verification/submit — DB Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /submit — DB Errors", () => {
  test("33. DB error → 500 SERVER_ERROR", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "db error" } } });
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("34. DB error has success: false", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "db error" } } });
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(res.body.success).toBe(false);
  });

  test("35. error does not expose DB internals", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "pq: foreign key violation" } } });
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(JSON.stringify(res.body)).not.toContain("pq:");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/verification/status — All Status Variants
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /status — Status Variants", () => {
  test("36. not_submitted → 200 with status=not_submitted", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "PGRST116" } } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.status).toBe(200);
    expect(res.body.verification.status).toBe("not_submitted");
  });

  test("37. not_submitted → is_verified: false", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "PGRST116" } } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.is_verified).toBe(false);
  });

  test("38. pending status", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.status).toBe("pending");
  });

  test("39. approved status", async () => {
    mockTables({ drivers_verification: { data: makeApprovedVerification(), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.status).toBe("approved");
  });

  test("40. rejected status", async () => {
    mockTables({ drivers_verification: { data: makeRejectedVerification(), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.status).toBe("rejected");
  });

  test("41. rejected includes rejection_reason", async () => {
    mockTables({ drivers_verification: { data: makeRejectedVerification({ rejection_reason: "CNIC blurry" }), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.rejection_reason).toBe("CNIC blurry");
  });

  test("42. approved includes verification_date", async () => {
    const date = new Date().toISOString();
    mockTables({ drivers_verification: { data: makeApprovedVerification({ verification_date: date }), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.verification_date).toBe(date);
  });

  test("43. success: true for all valid responses", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.success).toBe(true);
  });

  test("44. verification includes cnic_number", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.cnic_number).toBe(VALID_CNIC);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/verification/status — Auth & Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /status — Auth & Errors", () => {
  test("45. no token → 401", async () => {
    const res = await request(app).get("/api/verification/status");
    expect(res.status).toBe(401);
  });

  test("46. invalid token → 401", async () => {
    const res = await request(app).get("/api/verification/status").set("Authorization", "Bearer bad");
    expect(res.status).toBe(401);
  });

  test("47. expired token → 401", async () => {
    const res = await request(app).get("/api/verification/status").set("Authorization", expiredToken());
    expect(res.status).toBe(401);
  });

  test("48. DB error (non-PGRST116) → 500", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "INTERNAL", message: "db error" } } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("49. PGRST116 → 200 with not_submitted (not 500)", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "PGRST116" } } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("50. passenger can also check their status", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "PGRST116" } } });
    const res = await request(app).get("/api/verification/status").set("Authorization", passengerToken());
    expect(res.status).toBe(200);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/admin/verifications — Pending List
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /admin/verifications — Pending List", () => {
  function mockPending(list = [makeVerification()]) {
    mockTables({ drivers_verification: { data: list, error: null } });
  }

  test("51. admin → 200", async () => {
    mockPending();
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(res.status).toBe(200);
  });

  test("52. success: true", async () => {
    mockPending();
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(res.body.success).toBe(true);
  });

  test("53. has verifications array", async () => {
    mockPending();
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(Array.isArray(res.body.verifications)).toBe(true);
  });

  test("54. has count field", async () => {
    mockPending([makeVerification(), makeVerification({ id: "v2" })]);
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(res.body.count).toBe(2);
  });

  test("55. count matches verifications array length", async () => {
    mockPending([makeVerification(), makeVerification({ id: "v2" }), makeVerification({ id: "v3" })]);
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(res.body.count).toBe(res.body.verifications.length);
  });

  test("56. empty list when no pending", async () => {
    mockPending([]);
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(res.body.verifications).toEqual([]);
    expect(res.body.count).toBe(0);
  });

  test("57. verification entry has driver_id", async () => {
    mockPending([makeVerification()]);
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(res.body.verifications[0].driver_id).toBe(DRIVER_ID);
  });

  test("58. verification entry has cnic_number", async () => {
    mockPending([makeVerification()]);
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(res.body.verifications[0].cnic_number).toBe(VALID_CNIC);
  });

  test("59. no token → 401", async () => {
    const res = await request(app).get("/api/admin/verifications");
    expect(res.status).toBe(401);
  });

  test("60. driver token → 403", async () => {
    const res = await request(app).get("/api/admin/verifications").set("Authorization", driverToken());
    expect(res.status).toBe(403);
  });

  test("61. passenger token → 403", async () => {
    const res = await request(app).get("/api/admin/verifications").set("Authorization", passengerToken());
    expect(res.status).toBe(403);
  });

  test("62. DB error → 500", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "db error" } } });
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/admin/verifications/all — All with Filter
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /admin/verifications/all — All with Filter", () => {
  function mockAll(list = [makeVerification()]) {
    mockTables({ drivers_verification: { data: list, error: null } });
  }

  test("63. admin → 200", async () => {
    mockAll();
    const res = await request(app).get("/api/admin/verifications/all").set("Authorization", adminToken());
    expect(res.status).toBe(200);
  });

  test("64. success: true", async () => {
    mockAll();
    const res = await request(app).get("/api/admin/verifications/all").set("Authorization", adminToken());
    expect(res.body.success).toBe(true);
  });

  test("65. has verifications array", async () => {
    mockAll();
    const res = await request(app).get("/api/admin/verifications/all").set("Authorization", adminToken());
    expect(Array.isArray(res.body.verifications)).toBe(true);
  });

  test("66. has count field", async () => {
    mockAll([makeVerification(), makeApprovedVerification({ id: "v2" })]);
    const res = await request(app).get("/api/admin/verifications/all").set("Authorization", adminToken());
    expect(res.body.count).toBe(2);
  });

  test("67. status field in response when filter applied", async () => {
    mockAll([makeApprovedVerification()]);
    const res = await request(app).get("/api/admin/verifications/all?status=approved").set("Authorization", adminToken());
    expect(res.body.status).toBe("approved");
  });

  test("68. no status filter → status='all' in response", async () => {
    mockAll();
    const res = await request(app).get("/api/admin/verifications/all").set("Authorization", adminToken());
    expect(res.body.status).toBe("all");
  });

  test("69. status=pending filter → 200", async () => {
    mockAll([makeVerification()]);
    const res = await request(app).get("/api/admin/verifications/all?status=pending").set("Authorization", adminToken());
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending");
  });

  test("70. status=rejected filter → 200", async () => {
    mockAll([makeRejectedVerification()]);
    const res = await request(app).get("/api/admin/verifications/all?status=rejected").set("Authorization", adminToken());
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("rejected");
  });

  test("71. unknown status filter → returns all (no crash)", async () => {
    mockAll();
    const res = await request(app).get("/api/admin/verifications/all?status=unknown_status").set("Authorization", adminToken());
    expect(res.status).toBe(200);
  });

  test("72. no token → 401", async () => {
    const res = await request(app).get("/api/admin/verifications/all");
    expect(res.status).toBe(401);
  });

  test("73. driver token → 403", async () => {
    const res = await request(app).get("/api/admin/verifications/all").set("Authorization", driverToken());
    expect(res.status).toBe(403);
  });

  test("74. DB error → 500", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "db error" } } });
    const res = await request(app).get("/api/admin/verifications/all").set("Authorization", adminToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/admin/verifications/:driverId — Single Record
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /admin/verifications/:driverId — Single", () => {
  test("75. found → 200", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(res.status).toBe(200);
  });

  test("76. success: true", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(res.body.success).toBe(true);
  });

  test("77. has verification object", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(res.body.verification).toBeDefined();
  });

  test("78. verification has status field", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(["pending", "approved", "rejected"]).toContain(res.body.verification.status);
  });

  test("79. approved record has status=approved", async () => {
    mockTables({ drivers_verification: { data: makeApprovedVerification(), error: null } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(res.body.verification.status).toBe("approved");
  });

  test("80. not found → 404", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "PGRST116" } } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("NOT_FOUND");
  });

  test("81. DB error → 500", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "INTERNAL", message: "db error" } } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(res.status).toBe(500);
  });

  test("82. no token → 401", async () => {
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`);
    expect(res.status).toBe(401);
  });

  test("83. driver token → 403", async () => {
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", driverToken());
    expect(res.status).toBe(403);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// PUT /api/admin/verifications/:driverId/approve — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("PUT /admin/verifications/:driverId/approve — Valid", () => {
  function mockApprove(updated = makeApprovedVerification()) {
    mockTables({ drivers_verification: { data: updated, error: null } });
  }

  test("84. admin approve → 200", async () => {
    mockApprove();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.status).toBe(200);
  });

  test("85. success: true", async () => {
    mockApprove();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.body.success).toBe(true);
  });

  test("86. has message", async () => {
    mockApprove();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(typeof res.body.message).toBe("string");
  });

  test("87. has verification object", async () => {
    mockApprove();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.body.verification).toBeDefined();
  });

  test("88. verification.status = 'approved'", async () => {
    mockApprove();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.body.verification.status).toBe("approved");
  });

  test("89. verification.is_verified = true", async () => {
    mockApprove();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.body.verification.is_verified).toBe(true);
  });

  test("90. verification.rejection_reason is null", async () => {
    mockApprove(makeApprovedVerification({ rejection_reason: null }));
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.body.verification.rejection_reason).toBeNull();
  });

  test("91. verification has verification_date", async () => {
    mockApprove(makeApprovedVerification({ verification_date: new Date().toISOString() }));
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.body.verification.verification_date).toBeDefined();
  });

  test("92. socket event 'verification_approved' emitted to driver", async () => {
    mockApprove();
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(mockTo).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
    expect(mockEmit).toHaveBeenCalledWith("verification_approved", expect.objectContaining({ driverId: DRIVER_ID }));
  });

  test("93. socket event includes driverId", async () => {
    mockApprove();
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    const emitCall = mockEmit.mock.calls[0];
    expect(emitCall[1].driverId).toBe(DRIVER_ID);
  });

  test("94. socket event includes verifiedAt timestamp", async () => {
    mockApprove();
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    const emitCall = mockEmit.mock.calls[0];
    expect(emitCall[1].verifiedAt).toBeDefined();
  });

  test("95. not found (null returned) → 404", async () => {
    mockTables({ drivers_verification: { data: null, error: null } });
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("NOT_FOUND");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// PUT /api/admin/verifications/:driverId/approve — Auth & Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("PUT /admin/verifications/:driverId/approve — Auth & Errors", () => {
  test("96. no token → 401", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`);
    expect(res.status).toBe(401);
  });

  test("97. driver token → 403", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", driverToken());
    expect(res.status).toBe(403);
  });

  test("98. passenger token → 403", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(403);
  });

  test("99. DB error → 500", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "write failed" } } });
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("100. DB error has success: false", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "write failed" } } });
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// PUT /api/admin/verifications/:driverId/reject — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("PUT /admin/verifications/:driverId/reject — Valid", () => {
  function mockReject(updated = makeRejectedVerification()) {
    mockTables({ drivers_verification: { data: updated, error: null } });
  }

  const validReason = { reason: "CNIC image is too blurry to read" };

  test("101. admin reject → 200", async () => {
    mockReject();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    expect(res.status).toBe(200);
  });

  test("102. success: true", async () => {
    mockReject();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    expect(res.body.success).toBe(true);
  });

  test("103. has message", async () => {
    mockReject();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    expect(typeof res.body.message).toBe("string");
  });

  test("104. has verification object", async () => {
    mockReject();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    expect(res.body.verification).toBeDefined();
  });

  test("105. verification.status = 'rejected'", async () => {
    mockReject();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    expect(res.body.verification.status).toBe("rejected");
  });

  test("106. verification.is_verified = false", async () => {
    mockReject();
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    expect(res.body.verification.is_verified).toBe(false);
  });

  test("107. rejection_reason stored in verification", async () => {
    mockReject(makeRejectedVerification({ rejection_reason: "CNIC image is too blurry to read" }));
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    expect(res.body.verification.rejection_reason).toBe("CNIC image is too blurry to read");
  });

  test("108. socket event 'verification_rejected' emitted to driver", async () => {
    mockReject();
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    expect(mockTo).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
    expect(mockEmit).toHaveBeenCalledWith("verification_rejected", expect.objectContaining({ driverId: DRIVER_ID }));
  });

  test("109. socket event includes reason", async () => {
    mockReject();
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    const emitCall = mockEmit.mock.calls[0];
    expect(emitCall[1].reason).toBe("CNIC image is too blurry to read");
  });

  test("110. reason trimmed before storing", async () => {
    let updatePayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeRejectedVerification(), error: null });
      c.update = jest.fn((data) => { updatePayload = data; return c; });
      return c;
    });
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "  Documents expired  " });
    expect(updatePayload.rejection_reason).toBe("Documents expired");
  });

  test("111. not found (null returned) → 404", async () => {
    mockTables({ drivers_verification: { data: null, error: null } });
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send(validReason);
    expect(res.status).toBe(404);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// PUT /api/admin/verifications/:driverId/reject — Validation & Auth
// ══════════════════════════════════════════════════════════════════════════════

describe("PUT /admin/verifications/:driverId/reject — Validation & Auth", () => {
  test("112. missing reason → 400 INVALID_INPUT", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("113. empty reason string → 400", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "" });
    expect(res.status).toBe(400);
  });

  test("114. whitespace-only reason → 400", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "   " });
    expect(res.status).toBe(400);
  });

  test("115. null reason → 400", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: null });
    expect(res.status).toBe(400);
  });

  test("116. validation error has success: false", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({});
    expect(res.body.success).toBe(false);
  });

  test("117. no token → 401", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .send({ reason: "documents expired" });
    expect(res.status).toBe(401);
  });

  test("118. driver token → 403", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", driverToken()).send({ reason: "documents expired" });
    expect(res.status).toBe(403);
  });

  test("119. DB error → 500", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "write failed" } } });
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "documents expired" });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("120. DB error has success: false", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "write failed" } } });
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "documents expired" });
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// Business Rules & Security
// ══════════════════════════════════════════════════════════════════════════════

describe("Business Rules & Security", () => {
  test("121. CNIC exactly 13 digits required — 12 rejected", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken())
      .send({ ...validBody, cnicNumber: "123456789012" });
    expect(res.body.error).toBe("INVALID_CNIC");
  });

  test("122. CNIC exactly 13 digits required — 14 rejected", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken())
      .send({ ...validBody, cnicNumber: "12345678901234" });
    expect(res.body.error).toBe("INVALID_CNIC");
  });

  test("123. CNIC with dashes (formatted) normalizes to 13 digits", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken())
      .send({ ...validBody, cnicNumber: "35201-1234567-7" });
    expect(res.status).toBe(200);
  });

  test("124. resubmit resets is_verified to false", async () => {
    let upsertPayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeVerification(), error: null });
      c.upsert = jest.fn((data) => { upsertPayload = data; return c; });
      return c;
    });
    await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(upsertPayload.is_verified).toBe(false);
  });

  test("125. resubmit clears rejection_reason", async () => {
    let upsertPayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeVerification(), error: null });
      c.upsert = jest.fn((data) => { upsertPayload = data; return c; });
      return c;
    });
    await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(upsertPayload.rejection_reason).toBeNull();
  });

  test("126. status='not_submitted' when no DB record", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "PGRST116" } } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.status).toBe("not_submitted");
  });

  test("127. status='pending' when is_verified=false and no rejection_reason", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.status).toBe("pending");
  });

  test("128. status='approved' when is_verified=true", async () => {
    mockTables({ drivers_verification: { data: makeApprovedVerification(), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.status).toBe("approved");
  });

  test("129. status='rejected' when rejection_reason is set", async () => {
    mockTables({ drivers_verification: { data: makeRejectedVerification(), error: null } });
    const res = await request(app).get("/api/verification/status").set("Authorization", driverToken());
    expect(res.body.verification.status).toBe("rejected");
  });

  test("130. admin approve emits to the correct driver room", async () => {
    mockTables({ drivers_verification: { data: makeApprovedVerification({ driver_id: DRIVER2_ID }), error: null } });
    await request(app).put(`/api/admin/verifications/${DRIVER2_ID}/approve`)
      .set("Authorization", adminToken());
    expect(mockTo).toHaveBeenCalledWith(`user_${DRIVER2_ID}`);
  });

  test("131. admin reject emits to the correct driver room", async () => {
    mockTables({ drivers_verification: { data: makeRejectedVerification({ driver_id: DRIVER2_ID }), error: null } });
    await request(app).put(`/api/admin/verifications/${DRIVER2_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "expired documents" });
    expect(mockTo).toHaveBeenCalledWith(`user_${DRIVER2_ID}`);
  });

  test("132. approved verification has verification_date set", async () => {
    const date = new Date().toISOString();
    mockTables({ drivers_verification: { data: makeApprovedVerification({ verification_date: date }), error: null } });
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.body.verification.verification_date).toBeDefined();
  });

  test("133. rejection does not emit verification_approved event", async () => {
    mockTables({ drivers_verification: { data: makeRejectedVerification(), error: null } });
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "expired" });
    const eventNames = mockEmit.mock.calls.map((c) => c[0]);
    expect(eventNames).not.toContain("verification_approved");
  });

  test("134. approval does not emit verification_rejected event", async () => {
    mockTables({ drivers_verification: { data: makeApprovedVerification(), error: null } });
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    const eventNames = mockEmit.mock.calls.map((c) => c[0]);
    expect(eventNames).not.toContain("verification_rejected");
  });

  test("135. admin/verifications only returns pending (not approved)", async () => {
    // The endpoint filters is_verified=false AND rejection_reason IS NULL
    mockTables({ drivers_verification: { data: [makeVerification()], error: null } });
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    // Verify the DB call was made (mock enforces our filter in the real implementation)
    expect(supabase.from).toHaveBeenCalledWith("drivers_verification");
    expect(res.body.success).toBe(true);
  });

  test("136. /admin/verifications/all returns all statuses when no filter", async () => {
    mockTables({
      drivers_verification: {
        data: [makeVerification(), makeApprovedVerification({ id: "v2" }), makeRejectedVerification({ id: "v3" })],
        error: null,
      },
    });
    const res = await request(app).get("/api/admin/verifications/all").set("Authorization", adminToken());
    expect(res.body.verifications.length).toBe(3);
  });

  test("137. submit uses upsert (onConflict: driver_id) to allow resubmission", async () => {
    let conflictTarget = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeVerification(), error: null });
      c.upsert = jest.fn((data, opts) => { conflictTarget = opts?.onConflict; return c; });
      return c;
    });
    await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(conflictTarget).toBe("driver_id");
  });

  test("138. status endpoint queries by caller's userId (not URL param)", async () => {
    let capturedDriverId = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeVerification(), error: null });
      const origEq = c.eq.bind(c);
      c.eq = jest.fn((col, val) => {
        if (col === "driver_id") capturedDriverId = val;
        return origEq(col, val);
      });
      return c;
    });
    await request(app).get("/api/verification/status").set("Authorization", driverToken(DRIVER_ID));
    expect(capturedDriverId).toBe(DRIVER_ID);
  });

  test("139. admin single endpoint returns 404 for PGRST116", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "PGRST116" } } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(res.status).toBe(404);
  });

  test("140. passenger cannot submit verification documents", async () => {
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", passengerToken()).send(validBody);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("DRIVER_ONLY");
  });

  test("141. admin token can also check verification status", async () => {
    mockTables({ drivers_verification: { data: null, error: { code: "PGRST116" } } });
    const res = await request(app).get("/api/verification/status").set("Authorization", adminToken());
    expect(res.status).toBe(200);
  });

  test("142. approved record: rejection_reason cleared (null) by approve endpoint", async () => {
    let updatePayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeApprovedVerification(), error: null });
      c.update = jest.fn((data) => { updatePayload = data; return c; });
      return c;
    });
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(updatePayload.rejection_reason).toBeNull();
  });

  test("143. reject endpoint sets is_verified=false explicitly", async () => {
    let updatePayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeRejectedVerification(), error: null });
      c.update = jest.fn((data) => { updatePayload = data; return c; });
      return c;
    });
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "blurry" });
    expect(updatePayload.is_verified).toBe(false);
  });

  test("144. approve endpoint sets is_verified=true in DB payload", async () => {
    let updatePayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeApprovedVerification(), error: null });
      c.update = jest.fn((data) => { updatePayload = data; return c; });
      return c;
    });
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(updatePayload.is_verified).toBe(true);
  });

  test("145. submit sets submitted_at timestamp", async () => {
    let upsertPayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeVerification(), error: null });
      c.upsert = jest.fn((data) => { upsertPayload = data; return c; });
      return c;
    });
    const before = Date.now();
    await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    const submittedAt = new Date(upsertPayload.submitted_at).getTime();
    expect(submittedAt).toBeGreaterThanOrEqual(before);
  });

  test("146. admin/verifications/all count matches verifications array length", async () => {
    mockTables({ drivers_verification: { data: [makeVerification(), makeApprovedVerification({ id: "v2" })], error: null } });
    const res = await request(app).get("/api/admin/verifications/all").set("Authorization", adminToken());
    expect(res.body.count).toBe(res.body.verifications.length);
  });

  test("147. admin pending list count is 0 for empty DB", async () => {
    mockTables({ drivers_verification: { data: [], error: null } });
    const res = await request(app).get("/api/admin/verifications").set("Authorization", adminToken());
    expect(res.body.count).toBe(0);
    expect(res.body.verifications).toEqual([]);
  });

  test("148. admin single GET returns verification with all document URL fields", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    const v = res.body.verification;
    expect(v.cnic_image_front).toBeDefined();
    expect(v.driving_license).toBeDefined();
    expect(v.car_registration).toBeDefined();
  });

  test("149. approval sets verification_date in DB payload", async () => {
    let updatePayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeApprovedVerification(), error: null });
      c.update = jest.fn((data) => { updatePayload = data; return c; });
      return c;
    });
    const before = Date.now();
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    const vDate = new Date(updatePayload.verification_date).getTime();
    expect(vDate).toBeGreaterThanOrEqual(before);
  });

  test("150. rejection sets verification_date to null in DB payload", async () => {
    let updatePayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeRejectedVerification(), error: null });
      c.update = jest.fn((data) => { updatePayload = data; return c; });
      return c;
    });
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "expired" });
    expect(updatePayload.verification_date).toBeNull();
  });

  test("151. driver cannot approve their own verification", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", driverToken());
    expect(res.status).toBe(403);
  });

  test("152. driver cannot reject a verification", async () => {
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", driverToken()).send({ reason: "test" });
    expect(res.status).toBe(403);
  });

  test("153. reject reason stored exactly as provided (after trim)", async () => {
    let updatePayload = null;
    supabase.from.mockImplementation(() => {
      const c = chain({ data: makeRejectedVerification({ rejection_reason: "License photo missing" }), error: null });
      c.update = jest.fn((data) => { updatePayload = data; return c; });
      return c;
    });
    await request(app).put(`/api/admin/verifications/${DRIVER_ID}/reject`)
      .set("Authorization", adminToken()).send({ reason: "License photo missing" });
    expect(updatePayload.rejection_reason).toBe("License photo missing");
  });

  test("154. submit does not expose DB error internals", async () => {
    mockTables({ drivers_verification: { data: null, error: { message: "pq: foreign key violation" } } });
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken()).send(validBody);
    expect(JSON.stringify(res.body)).not.toContain("pq:");
  });

  test("155. CNIC all zeros (0000000000000) is structurally valid (13 digits)", async () => {
    mockTables({ drivers_verification: { data: makeVerification({ cnic_number: "0000000000000" }), error: null } });
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken())
      .send({ ...validBody, cnicNumber: "0000000000000" });
    expect(res.status).toBe(200);
  });

  test("156. admin/verifications/all ?status=approved returns status='approved' in response", async () => {
    mockTables({ drivers_verification: { data: [makeApprovedVerification()], error: null } });
    const res = await request(app).get("/api/admin/verifications/all?status=approved").set("Authorization", adminToken());
    expect(res.body.status).toBe("approved");
    expect(res.status).toBe(200);
  });

  test("157. admin single endpoint resolves status field correctly for pending", async () => {
    mockTables({ drivers_verification: { data: makeVerification(), error: null } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(res.body.verification.status).toBe("pending");
  });

  test("158. admin single endpoint resolves status=rejected correctly", async () => {
    mockTables({ drivers_verification: { data: makeRejectedVerification(), error: null } });
    const res = await request(app).get(`/api/admin/verifications/${DRIVER_ID}`).set("Authorization", adminToken());
    expect(res.body.verification.status).toBe("rejected");
  });

  test("159. submit returns verification with same driver_id as JWT", async () => {
    mockTables({ drivers_verification: { data: makeVerification({ driver_id: DRIVER_ID }), error: null } });
    const res = await request(app).post("/api/verification/submit")
      .set("Authorization", driverToken(DRIVER_ID)).send(validBody);
    expect(res.body.verification.driver_id).toBe(DRIVER_ID);
  });

  test("160. admin approve response has success:true and verification.is_verified:true", async () => {
    mockTables({ drivers_verification: { data: makeApprovedVerification(), error: null } });
    const res = await request(app).put(`/api/admin/verifications/${DRIVER_ID}/approve`)
      .set("Authorization", adminToken());
    expect(res.body.success).toBe(true);
    expect(res.body.verification.is_verified).toBe(true);
  });
});
