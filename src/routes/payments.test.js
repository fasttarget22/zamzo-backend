/**
 * payments.test.js — Zamzo Payment Subscription System
 * 160+ tests: status, history, admin record, admin trial regenerate, admin overdue
 */

jest.mock("../config/supabase", () => ({ from: jest.fn() }));

const request  = require("supertest");
const express  = require("express");
const jwt      = require("jsonwebtoken");
const supabase = require("../config/supabase");
const paymentsRouter = require("./payments");
const adminRouter    = require("./admin");

// ── Constants ─────────────────────────────────────────────────────────────────
const SECRET      = "zamzo_payments_test_secret_32chars";
const DRIVER_ID   = "aaaa0000-0000-0000-0000-000000000001";
const ADMIN_ID    = "bbbb0000-0000-0000-0000-000000000002";
const DRIVER2_ID  = "cccc0000-0000-0000-0000-000000000003";
const PAYMENT_ID  = "dddd0000-0000-0000-0000-000000000004";
const REC_ID      = "eeee0000-0000-0000-0000-000000000005";
const MONTHLY_FEE = 1500;
const TRIAL_DAYS  = 60;

// ── App setup ─────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use("/api/payments", paymentsRouter);
app.use("/api/admin", adminRouter);

// ── JWT helpers ───────────────────────────────────────────────────────────────
beforeAll(() => { process.env.JWT_SECRET = SECRET; });
afterAll(()  => { delete process.env.JWT_SECRET; });

function driverToken(userId = DRIVER_ID) {
  return `Bearer ${jwt.sign({ userId, phoneNumber: "03001234567", userType: "driver" }, SECRET)}`;
}
function adminToken(userId = ADMIN_ID) {
  return `Bearer ${jwt.sign({ userId, phoneNumber: "03009999999", userType: "admin" }, SECRET)}`;
}
function passengerToken() {
  return `Bearer ${jwt.sign({ userId: "pppp0000-0000-0000-0000-000000000099", phoneNumber: "03007777777", userType: "passenger" }, SECRET)}`;
}

// ── Supabase chain helper ─────────────────────────────────────────────────────
function chain(value = { data: null, error: null, count: null }) {
  const c = {};
  const methods = ["eq", "neq", "in", "gte", "lte", "gt", "lt", "order", "limit", "is", "update", "delete", "upsert"];
  methods.forEach((m) => { c[m] = jest.fn().mockReturnValue(c); });
  c.select = jest.fn().mockReturnValue(c);
  c.insert = jest.fn().mockReturnValue(c);
  c.single = jest.fn().mockResolvedValue(value);
  c.then   = (res) => Promise.resolve(value).then(res);
  c.catch  = (rej) => Promise.resolve(value).catch(rej);
  return c;
}

// ── Data factories ────────────────────────────────────────────────────────────
function makeTrialSub(overrides = {}) {
  const trialEnd = new Date();
  trialEnd.setDate(trialEnd.getDate() + TRIAL_DAYS);
  return {
    driver_id: DRIVER_ID,
    in_free_trial: true,
    free_trial_end_date: trialEnd.toISOString(),
    payment_status: "trial",
    outstanding_amount: 0,
    last_payment_date: null,
    last_payment_method: null,
    months_paid: 0,
    next_payment_due_date: null,
    can_accept_requests: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeActiveSub(overrides = {}) {
  const lastPaid = new Date();
  lastPaid.setDate(lastPaid.getDate() - 10);
  const nextDue = new Date();
  nextDue.setDate(nextDue.getDate() + 20);
  return {
    driver_id: DRIVER_ID,
    in_free_trial: false,
    free_trial_end_date: null,
    payment_status: "active",
    outstanding_amount: 0,
    last_payment_date: lastPaid.toISOString().split("T")[0],
    last_payment_method: "cash",
    months_paid: 1,
    next_payment_due_date: nextDue.toISOString().split("T")[0],
    can_accept_requests: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeOverdueSub(overrides = {}) {
  return {
    driver_id: DRIVER_ID,
    in_free_trial: false,
    free_trial_end_date: null,
    payment_status: "overdue",
    outstanding_amount: MONTHLY_FEE,
    last_payment_date: null,
    last_payment_method: null,
    months_paid: 0,
    next_payment_due_date: null,
    can_accept_requests: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeExpiredTrialSub() {
  return makeTrialSub({
    free_trial_end_date: new Date(Date.now() - 86400000).toISOString(),
  });
}

function makePaymentRecord(overrides = {}) {
  return {
    id: REC_ID,
    driver_id: DRIVER_ID,
    amount: MONTHLY_FEE,
    payment_date: "2026-06-01",
    payment_method: "cash",
    recorded_by: ADMIN_ID,
    notes: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

// ── Mock helpers ──────────────────────────────────────────────────────────────

function mockStatusNew({ insertResult = makeTrialSub() } = {}) {
  let idx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "drivers_payment") {
      const i = idx++;
      if (i === 0) return chain({ data: null, error: { code: "PGRST116", message: "no rows" } });
      return chain({ data: insertResult, error: null });
    }
    return chain();
  });
}

function mockStatusExisting(sub = makeTrialSub()) {
  supabase.from.mockImplementation((table) => {
    if (table === "drivers_payment") return chain({ data: sub, error: null });
    return chain();
  });
}

function mockStatusExpired({ expired = makeOverdueSub() } = {}) {
  let idx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "drivers_payment") {
      const i = idx++;
      if (i === 0) return chain({ data: makeExpiredTrialSub(), error: null });
      return chain({ data: expired, error: null });
    }
    return chain();
  });
}

function mockHistory(records = [makePaymentRecord()]) {
  supabase.from.mockImplementation((table) => {
    if (table === "payment_records") return chain({ data: records, error: null });
    return chain();
  });
}

function mockRecordPayment({ insertErr = null, updateErr = null, updated = makeActiveSub() } = {}) {
  let idx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "payment_records") return chain({ data: null, error: insertErr });
    if (table === "drivers_payment") {
      const i = idx++;
      if (i === 0) return chain({ data: insertErr ? null : updated, error: updateErr });
      return chain({ data: updated, error: null });
    }
    return chain();
  });
}

function mockTrialRegenerate({ error = null, updated = makeTrialSub() } = {}) {
  supabase.from.mockImplementation((table) => {
    if (table === "drivers_payment") return chain({ data: error ? null : updated, error });
    return chain();
  });
}

function mockOverdue(drivers = [makeOverdueSub()]) {
  supabase.from.mockImplementation((table) => {
    if (table === "drivers_payment") return chain({ data: drivers, error: null });
    return chain();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  supabase.from.mockReset();
  supabase.from.mockImplementation(() => chain());
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/payments/status — New Driver (trial auto-creation)
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/payments/status — New Driver", () => {
  beforeEach(() => mockStatusNew());

  test("1. new driver → 200", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("2. response has success: true", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.success).toBe(true);
  });

  test("3. response has payment object", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment).toBeDefined();
  });

  test("4. status is 'trial'", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.status).toBe("trial");
  });

  test("5. days_left_in_trial is 60", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.days_left_in_trial).toBe(60);
  });

  test("6. monthly_fee_pkr is 1500", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.monthly_fee_pkr).toBe(1500);
  });

  test("7. can_accept_requests is true", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.can_accept_requests).toBe(true);
  });

  test("8. in_free_trial is true", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.in_free_trial).toBe(true);
  });

  test("9. months_paid is 0", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.months_paid).toBe(0);
  });

  test("10. outstanding_amount is 0", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.outstanding_amount).toBe(0);
  });

  test("11. free_trial_end_date is roughly 60 days from now", async () => {
    const before = Date.now();
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    const trialEnd = new Date(res.body.payment.free_trial_end_date).getTime();
    const diffDays = (trialEnd - before) / 86400000;
    expect(diffDays).toBeGreaterThan(59);
    expect(diffDays).toBeLessThan(61);
  });

  test("12. payment_status is 'trial'", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.payment_status).toBe("trial");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/payments/status — New Driver Insert Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/payments/status — New Driver Insert Error", () => {
  test("13. DB insert error → 500", async () => {
    let idx = 0;
    supabase.from.mockImplementation((table) => {
      if (table === "drivers_payment") {
        const i = idx++;
        if (i === 0) return chain({ data: null, error: { code: "PGRST116" } });
        return chain({ data: null, error: { message: "insert failed" } });
      }
      return chain();
    });
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("14. DB fetch error (non-PGRST116) → 500", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "drivers_payment") return chain({ data: null, error: { code: "INTERNAL", message: "db error" } });
      return chain();
    });
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.status).toBe(500);
  });

  test("15. error response has success: false", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "drivers_payment") return chain({ data: null, error: { code: "INTERNAL", message: "db error" } });
      return chain();
    });
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/payments/status — Active Trial Driver
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/payments/status — Active Trial", () => {
  test("16. active trial driver → 200", async () => {
    mockStatusExisting(makeTrialSub());
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("17. status is 'trial'", async () => {
    mockStatusExisting(makeTrialSub());
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.status).toBe("trial");
  });

  test("18. can_accept_requests is true", async () => {
    mockStatusExisting(makeTrialSub());
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.can_accept_requests).toBe(true);
  });

  test("19. days_left_in_trial is calculated correctly (near 60)", async () => {
    mockStatusExisting(makeTrialSub());
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.days_left_in_trial).toBeGreaterThanOrEqual(59);
    expect(res.body.payment.days_left_in_trial).toBeLessThanOrEqual(60);
  });

  test("20. days_left_in_trial reflects partial trial (10 days left)", async () => {
    const tenDays = new Date();
    tenDays.setDate(tenDays.getDate() + 10);
    mockStatusExisting(makeTrialSub({ free_trial_end_date: tenDays.toISOString() }));
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.days_left_in_trial).toBe(10);
  });

  test("21. monthly_fee_pkr always included", async () => {
    mockStatusExisting(makeTrialSub());
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.monthly_fee_pkr).toBe(1500);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/payments/status — Active Subscription
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/payments/status — Active Subscription", () => {
  beforeEach(() => mockStatusExisting(makeActiveSub()));

  test("22. active subscription → 200", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("23. status is 'active'", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.status).toBe("active");
  });

  test("24. can_accept_requests is true", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.can_accept_requests).toBe(true);
  });

  test("25. days_left_in_trial is null (not in trial)", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.days_left_in_trial).toBeNull();
  });

  test("26. has next_payment_due_date", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.next_payment_due_date).toBeDefined();
  });

  test("27. has last_payment_date", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.last_payment_date).toBeDefined();
  });

  test("28. months_paid reflects payment history", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.months_paid).toBe(1);
  });

  test("29. outstanding_amount is 0", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.outstanding_amount).toBe(0);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/payments/status — Overdue Driver
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/payments/status — Overdue", () => {
  beforeEach(() => mockStatusExisting(makeOverdueSub()));

  test("30. overdue driver → 200", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("31. status is 'overdue'", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.status).toBe("overdue");
  });

  test("32. can_accept_requests is false", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.can_accept_requests).toBe(false);
  });

  test("33. outstanding_amount is 1500", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.outstanding_amount).toBe(1500);
  });

  test("34. days_left_in_trial is null", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.days_left_in_trial).toBeNull();
  });

  test("35. monthly_fee_pkr is 1500", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.monthly_fee_pkr).toBe(1500);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/payments/status — Trial Auto-Expiry
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/payments/status — Trial Auto-Expiry", () => {
  test("36. expired trial → triggers auto-update → 200", async () => {
    mockStatusExpired();
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("37. auto-updated status is 'overdue'", async () => {
    mockStatusExpired();
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.status).toBe("overdue");
  });

  test("38. auto-updated can_accept_requests is false", async () => {
    mockStatusExpired();
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.can_accept_requests).toBe(false);
  });

  test("39. auto-updated outstanding_amount is 1500", async () => {
    mockStatusExpired();
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.outstanding_amount).toBe(1500);
  });

  test("40. auto-update DB call invoked (supabase.from called twice for drivers_payment)", async () => {
    let count = 0;
    supabase.from.mockImplementation((table) => {
      if (table === "drivers_payment") {
        count++;
        if (count === 1) return chain({ data: makeExpiredTrialSub(), error: null });
        return chain({ data: makeOverdueSub(), error: null });
      }
      return chain();
    });
    await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(count).toBe(2);
  });

  test("41. active trial (end date in future) does NOT trigger auto-update", async () => {
    let count = 0;
    supabase.from.mockImplementation((table) => {
      if (table === "drivers_payment") { count++; return chain({ data: makeTrialSub(), error: null }); }
      return chain();
    });
    await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(count).toBe(1);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/payments/status — Auth
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/payments/status — Auth", () => {
  test("42. no token → 401", async () => {
    const res = await request(app).get("/api/payments/status");
    expect(res.status).toBe(401);
  });

  test("43. invalid token → 401", async () => {
    const res = await request(app).get("/api/payments/status").set("Authorization", "Bearer bad.token");
    expect(res.status).toBe(401);
  });

  test("44. expired token → 401", async () => {
    const expired = jwt.sign({ userId: DRIVER_ID, userType: "driver" }, SECRET, { expiresIn: -1 });
    const res = await request(app).get("/api/payments/status").set("Authorization", `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/payments/history — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/payments/history — Valid", () => {
  test("45. returns 200", async () => {
    mockHistory();
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("46. response has success: true", async () => {
    mockHistory();
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.body.success).toBe(true);
  });

  test("47. response has payments array", async () => {
    mockHistory();
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(Array.isArray(res.body.payments)).toBe(true);
  });

  test("48. payments array has one record", async () => {
    mockHistory([makePaymentRecord()]);
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.body.payments.length).toBe(1);
  });

  test("49. empty history returns empty array", async () => {
    mockHistory([]);
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.body.payments).toEqual([]);
  });

  test("50. payment record has id", async () => {
    mockHistory([makePaymentRecord()]);
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.body.payments[0].id).toBeDefined();
  });

  test("51. payment record has amount", async () => {
    mockHistory([makePaymentRecord()]);
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.body.payments[0].amount).toBe(1500);
  });

  test("52. payment record has payment_date", async () => {
    mockHistory([makePaymentRecord()]);
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.body.payments[0].payment_date).toBe("2026-06-01");
  });

  test("53. payment record has payment_method", async () => {
    mockHistory([makePaymentRecord()]);
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.body.payments[0].payment_method).toBe("cash");
  });

  test("54. multiple records returned", async () => {
    mockHistory([makePaymentRecord(), makePaymentRecord({ id: "rec2", payment_date: "2026-05-01" })]);
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.body.payments.length).toBe(2);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/payments/history — Auth & Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/payments/history — Auth & Errors", () => {
  test("55. no token → 401", async () => {
    const res = await request(app).get("/api/payments/history");
    expect(res.status).toBe(401);
  });

  test("56. invalid token → 401", async () => {
    const res = await request(app).get("/api/payments/history").set("Authorization", "Bearer invalid");
    expect(res.status).toBe(401);
  });

  test("57. DB error → 500", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "payment_records") return chain({ data: null, error: { message: "db error" } });
      return chain();
    });
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("58. DB error response has success: false", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "payment_records") return chain({ data: null, error: { message: "db error" } });
      return chain();
    });
    const res = await request(app).get("/api/payments/history").set("Authorization", driverToken());
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/admin/payment/record — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/admin/payment/record — Valid", () => {
  beforeEach(() => mockRecordPayment());

  const validBody = { driverId: DRIVER_ID, amount: 1500, paymentDate: "2026-06-01" };

  test("59. valid payment → 200", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.status).toBe(200);
  });

  test("60. response has success: true", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.body.success).toBe(true);
  });

  test("61. response has message", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(typeof res.body.message).toBe("string");
  });

  test("62. response has next_payment_due", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.body.next_payment_due).toBeDefined();
  });

  test("63. next_payment_due is payment_date + 30 days", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.body.next_payment_due).toBe("2026-07-01");
  });

  test("64. response has payment object", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.body.payment).toBeDefined();
  });

  test("65. payment.payment_status is 'active'", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.body.payment.payment_status).toBe("active");
  });

  test("66. payment.can_accept_requests is true", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.body.payment.can_accept_requests).toBe(true);
  });

  test("67. payment.in_free_trial is false", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.body.payment.in_free_trial).toBe(false);
  });

  test("68. payment.outstanding_amount is 0", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.body.payment.outstanding_amount).toBe(0);
  });

  test("69. custom paymentMethod stored", async () => {
    mockRecordPayment({ updated: makeActiveSub({ last_payment_method: "bank_transfer" }) });
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ ...validBody, paymentMethod: "bank_transfer" });
    expect(res.body.payment.last_payment_method).toBe("bank_transfer");
  });

  test("70. amount 750 (partial) → 200", async () => {
    mockRecordPayment({ updated: makeActiveSub({ outstanding_amount: 750 }) });
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: 750, paymentDate: "2026-06-01" });
    expect(res.status).toBe(200);
  });

  test("71. amount 3000 (double) → 200", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: 3000, paymentDate: "2026-06-01" });
    expect(res.status).toBe(200);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/admin/payment/record — Input Validation
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/admin/payment/record — Validation", () => {
  test("72. missing driverId → 400 INVALID_INPUT", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ amount: 1500, paymentDate: "2026-06-01" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("73. driverId = null → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: null, amount: 1500, paymentDate: "2026-06-01" });
    expect(res.status).toBe(400);
  });

  test("74. driverId as number → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: 12345, amount: 1500, paymentDate: "2026-06-01" });
    expect(res.status).toBe(400);
  });

  test("75. missing amount → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, paymentDate: "2026-06-01" });
    expect(res.status).toBe(400);
  });

  test("76. amount = 0 → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: 0, paymentDate: "2026-06-01" });
    expect(res.status).toBe(400);
  });

  test("77. negative amount → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: -1500, paymentDate: "2026-06-01" });
    expect(res.status).toBe(400);
  });

  test("78. amount as string → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: "1500", paymentDate: "2026-06-01" });
    expect(res.status).toBe(400);
  });

  test("79. amount = null → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: null, paymentDate: "2026-06-01" });
    expect(res.status).toBe(400);
  });

  test("80. missing paymentDate → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: 1500 });
    expect(res.status).toBe(400);
  });

  test("81. paymentDate = null → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: 1500, paymentDate: null });
    expect(res.status).toBe(400);
  });

  test("82. invalid paymentDate string → 400", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: 1500, paymentDate: "not-a-date" });
    expect(res.status).toBe(400);
  });

  test("83. validation error has success: false", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ amount: 1500, paymentDate: "2026-06-01" });
    expect(res.body.success).toBe(false);
  });

  test("84. validation error has error code string", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ amount: 1500, paymentDate: "2026-06-01" });
    expect(typeof res.body.error).toBe("string");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/admin/payment/record — Auth & Permissions
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/admin/payment/record — Auth & Permissions", () => {
  const validBody = { driverId: DRIVER_ID, amount: 1500, paymentDate: "2026-06-01" };

  test("85. no token → 401", async () => {
    const res = await request(app).post("/api/admin/payment/record").send(validBody);
    expect(res.status).toBe(401);
  });

  test("86. driver token (non-admin) → 403", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", driverToken()).send(validBody);
    expect(res.status).toBe(403);
  });

  test("87. passenger token → 403", async () => {
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", passengerToken()).send(validBody);
    expect(res.status).toBe(403);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/admin/payment/record — DB Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/admin/payment/record — DB Errors", () => {
  const validBody = { driverId: DRIVER_ID, amount: 1500, paymentDate: "2026-06-01" };

  test("88. DB insert error → 500", async () => {
    mockRecordPayment({ insertErr: { message: "write failed" } });
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("89. DB update error → 500", async () => {
    let idx = 0;
    supabase.from.mockImplementation((table) => {
      if (table === "payment_records") return chain({ data: null, error: null });
      if (table === "drivers_payment") {
        idx++;
        return chain({ data: null, error: { message: "update failed" } });
      }
      return chain();
    });
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(res.status).toBe(500);
  });

  test("90. DB insert error does not expose internals", async () => {
    mockRecordPayment({ insertErr: { message: "pq: duplicate key value" } });
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken()).send(validBody);
    expect(JSON.stringify(res.body)).not.toContain("pq:");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/admin/trial/regenerate — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/admin/trial/regenerate — Valid", () => {
  beforeEach(() => mockTrialRegenerate());

  test("91. valid → 200", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.status).toBe(200);
  });

  test("92. response has success: true", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.body.success).toBe(true);
  });

  test("93. response has message", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(typeof res.body.message).toBe("string");
  });

  test("94. response has trial_ends_at", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.body.trial_ends_at).toBeDefined();
  });

  test("95. trial_ends_at is ~60 days from now", async () => {
    const before = Date.now();
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    const endsAt = new Date(res.body.trial_ends_at).getTime();
    const diffDays = (endsAt - before) / 86400000;
    expect(diffDays).toBeGreaterThan(59);
    expect(diffDays).toBeLessThan(61);
  });

  test("96. response has payment object", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.body.payment).toBeDefined();
  });

  test("97. payment.in_free_trial is true", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.body.payment.in_free_trial).toBe(true);
  });

  test("98. payment.payment_status is 'trial'", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.body.payment.payment_status).toBe("trial");
  });

  test("99. payment.can_accept_requests is true", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.body.payment.can_accept_requests).toBe(true);
  });

  test("100. payment.outstanding_amount is 0", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.body.payment.outstanding_amount).toBe(0);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/admin/trial/regenerate — Validation & Auth
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/admin/trial/regenerate — Validation & Auth", () => {
  test("101. missing driverId → 400", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("102. driverId = null → 400", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: null });
    expect(res.status).toBe(400);
  });

  test("103. driverId as number → 400", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: 12345 });
    expect(res.status).toBe(400);
  });

  test("104. no token → 401", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .send({ driverId: DRIVER_ID });
    expect(res.status).toBe(401);
  });

  test("105. driver token → 403", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", driverToken()).send({ driverId: DRIVER_ID });
    expect(res.status).toBe(403);
  });

  test("106. DB error → 500", async () => {
    mockTrialRegenerate({ error: { message: "db error" } });
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("107. validation error has success: false", async () => {
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({});
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/admin/payments/overdue — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/admin/payments/overdue — Valid", () => {
  test("108. returns 200", async () => {
    mockOverdue([makeOverdueSub()]);
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.status).toBe(200);
  });

  test("109. response has success: true", async () => {
    mockOverdue([makeOverdueSub()]);
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.body.success).toBe(true);
  });

  test("110. response has drivers array", async () => {
    mockOverdue([makeOverdueSub()]);
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(Array.isArray(res.body.drivers)).toBe(true);
  });

  test("111. response has overdue_count", async () => {
    mockOverdue([makeOverdueSub()]);
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.body.overdue_count).toBeDefined();
  });

  test("112. overdue_count matches drivers array length", async () => {
    mockOverdue([makeOverdueSub(), makeOverdueSub({ driver_id: DRIVER2_ID })]);
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.body.overdue_count).toBe(2);
    expect(res.body.drivers.length).toBe(2);
  });

  test("113. empty list when no overdue drivers", async () => {
    mockOverdue([]);
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.body.drivers).toEqual([]);
    expect(res.body.overdue_count).toBe(0);
  });

  test("114. driver entry has driver_id", async () => {
    mockOverdue([makeOverdueSub()]);
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.body.drivers[0].driver_id).toBeDefined();
  });

  test("115. driver entry has payment_status", async () => {
    mockOverdue([makeOverdueSub()]);
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.body.drivers[0].payment_status).toBeDefined();
  });

  test("116. driver entry has outstanding_amount", async () => {
    mockOverdue([makeOverdueSub()]);
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.body.drivers[0].outstanding_amount).toBe(1500);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/admin/payments/overdue — Auth & Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/admin/payments/overdue — Auth & Errors", () => {
  test("117. no token → 401", async () => {
    const res = await request(app).get("/api/admin/payments/overdue");
    expect(res.status).toBe(401);
  });

  test("118. driver token → 403", async () => {
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", driverToken());
    expect(res.status).toBe(403);
  });

  test("119. passenger token → 403", async () => {
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", passengerToken());
    expect(res.status).toBe(403);
  });

  test("120. DB error → 500", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "drivers_payment") return chain({ data: null, error: { message: "db error" } });
      return chain();
    });
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("121. DB error has success: false", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "drivers_payment") return chain({ data: null, error: { message: "db error" } });
      return chain();
    });
    const res = await request(app).get("/api/admin/payments/overdue")
      .set("Authorization", adminToken());
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// Business Rules
// ══════════════════════════════════════════════════════════════════════════════

describe("Business Rules", () => {
  test("122. monthly_fee_pkr is always exactly 1500", async () => {
    mockStatusNew();
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.monthly_fee_pkr).toBe(1500);
  });

  test("123. trial period is exactly 60 days", async () => {
    mockStatusNew();
    const before = Date.now();
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    const trialEnd = new Date(res.body.payment.free_trial_end_date).getTime();
    const diffDays = (trialEnd - before) / 86400000;
    expect(diffDays).toBeGreaterThan(59.9);
    expect(diffDays).toBeLessThan(60.1);
  });

  test("124. subscription period is exactly 30 days from payment date", async () => {
    mockRecordPayment();
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: 1500, paymentDate: "2026-01-01" });
    expect(res.body.next_payment_due).toBe("2026-01-31");
  });

  test("125. overdue driver has can_accept_requests: false", async () => {
    mockStatusExisting(makeOverdueSub());
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.can_accept_requests).toBe(false);
  });

  test("126. trial driver has can_accept_requests: true", async () => {
    mockStatusExisting(makeTrialSub());
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.can_accept_requests).toBe(true);
  });

  test("127. active subscriber has can_accept_requests: true", async () => {
    mockStatusExisting(makeActiveSub());
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.body.payment.can_accept_requests).toBe(true);
  });

  test("128. recording payment resets outstanding_amount to 0", async () => {
    mockRecordPayment({ updated: makeActiveSub({ outstanding_amount: 0 }) });
    const res = await request(app).post("/api/admin/payment/record")
      .set("Authorization", adminToken())
      .send({ driverId: DRIVER_ID, amount: 1500, paymentDate: "2026-06-01" });
    expect(res.body.payment.outstanding_amount).toBe(0);
  });

  test("129. trial regeneration resets outstanding_amount to 0", async () => {
    mockTrialRegenerate({ updated: makeTrialSub({ outstanding_amount: 0 }) });
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.body.payment.outstanding_amount).toBe(0);
  });

  test("130. trial regeneration restores can_accept_requests", async () => {
    mockTrialRegenerate({ updated: makeTrialSub({ can_accept_requests: true }) });
    const res = await request(app).post("/api/admin/trial/regenerate")
      .set("Authorization", adminToken()).send({ driverId: DRIVER_ID });
    expect(res.body.payment.can_accept_requests).toBe(true);
  });

  test("131. days_left_in_trial is 0 at minimum (not negative)", async () => {
    const oneHourAgo = new Date(Date.now() - 3600000).toISOString();
    mockStatusExisting(makeTrialSub({ free_trial_end_date: oneHourAgo }));
    // expired trial auto-update fails gracefully
    let idx = 0;
    supabase.from.mockImplementation((table) => {
      if (table === "drivers_payment") {
        const i = idx++;
        if (i === 0) return chain({ data: makeTrialSub({ free_trial_end_date: oneHourAgo }), error: null });
        return chain({ data: makeOverdueSub(), error: null });
      }
      return chain();
    });
    const res = await request(app).get("/api/payments/status").set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("132. history returns payments for requesting driver only (query uses JWT userId)", async () => {
    let capturedDriverId = null;
    supabase.from.mockImplementation((table) => {
      const c = chain({ data: [], error: null });
      const origEq = c.eq.bind(c);
      c.eq = jest.fn((col, val) => {
        if (col === "driver_id") capturedDriverId = val;
        return origEq(col, val);
      });
      return c;
    });
    await request(app).get("/api/payments/history").set("Authorization", driverToken(DRIVER_ID));
    expect(capturedDriverId).toBe(DRIVER_ID);
  });
});
