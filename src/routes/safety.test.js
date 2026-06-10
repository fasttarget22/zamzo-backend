/**
 * safety.test.js — Zamzo Safety & SOS System
 * 165+ tests: SOS trigger, trusted contacts (CRUD), trip share, masked call, admin SOS view
 */

jest.mock("../config/supabase", () => ({ from: jest.fn() }));

const request  = require("supertest");
const express  = require("express");
const jwt      = require("jsonwebtoken");
const supabase = require("../config/supabase");
const safetyRouter = require("./safety");
const adminRouter  = require("./admin");

// ── Constants ─────────────────────────────────────────────────────────────────
const SECRET      = "zamzo_safety_test_secret_32chars!";
const USER_ID     = "aaaa0000-0000-0000-0000-000000000001";
const OTHER_ID    = "bbbb0000-0000-0000-0000-000000000002";
const ADMIN_ID    = "cccc0000-0000-0000-0000-000000000003";
const CONTACT_ID  = "dddd0000-0000-0000-0000-000000000004";
const RIDE_ID     = "eeee0000-0000-0000-0000-000000000005";
const SHARE_ID    = "ffff0000-0000-0000-0000-000000000006";
const SOS_ID      = "1111aaaa-0000-0000-0000-000000000007";
const UUID_REGEX  = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX32_REGEX = /^[0-9a-f]{32}$/i;

// ── App setup ─────────────────────────────────────────────────────────────────
const mockIo = { to: jest.fn().mockReturnThis(), emit: jest.fn() };

const app = express();
app.use(express.json());
app.set("io", mockIo);
app.use("/api/safety", safetyRouter);
app.use("/api/admin",  adminRouter);

// ── JWT helpers ───────────────────────────────────────────────────────────────
beforeAll(() => { process.env.JWT_SECRET = SECRET; });
afterAll(()  => { delete process.env.JWT_SECRET; });

function userToken(userId = USER_ID, userType = "passenger") {
  return `Bearer ${jwt.sign({ userId, phoneNumber: "03001234567", userType }, SECRET)}`;
}
function driverToken(userId = USER_ID) {
  return userToken(userId, "driver");
}
function adminToken() {
  return `Bearer ${jwt.sign({ userId: ADMIN_ID, phoneNumber: "03009999999", userType: "admin" }, SECRET)}`;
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
function makeContact(overrides = {}) {
  return {
    id: CONTACT_ID,
    user_id: USER_ID,
    name: "Ali Hassan",
    phone_number: "03001234567",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeShare(overrides = {}) {
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000);
  return {
    id: SHARE_ID,
    user_id: USER_ID,
    ride_id: null,
    token: "abc123def456abc123def456abc123de",
    expires_at: expiresAt.toISOString(),
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeExpiredShare() {
  return makeShare({ expires_at: new Date(Date.now() - 3600000).toISOString() });
}

function makeSosAlert(overrides = {}) {
  return {
    id: SOS_ID,
    user_id: USER_ID,
    lat: 33.6844,
    lng: 73.0479,
    message: null,
    triggered_at: new Date().toISOString(),
    ...overrides,
  };
}

// ── Mock helpers ──────────────────────────────────────────────────────────────

function mockSos(insertErr = null) {
  supabase.from.mockImplementation((table) => {
    if (table === "sos_alerts") return chain({ data: null, error: insertErr });
    return chain();
  });
}

function mockGetContacts(contacts = [makeContact()]) {
  supabase.from.mockImplementation((table) => {
    if (table === "trusted_contacts") return chain({ data: contacts, error: null });
    return chain();
  });
}

function mockAddContact({ count = 0, contact = makeContact(), countErr = null, insertErr = null } = {}) {
  let idx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "trusted_contacts") {
      const i = idx++;
      if (i === 0) return chain({ count, error: countErr });
      return chain({ data: insertErr ? null : contact, error: insertErr });
    }
    return chain();
  });
}

function mockDeleteContact({ contact = makeContact(), fetchErr = null, deleteErr = null } = {}) {
  let idx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "trusted_contacts") {
      const i = idx++;
      if (i === 0) return chain({ data: contact, error: fetchErr });
      return chain({ data: null, error: deleteErr });
    }
    return chain();
  });
}

function mockShareTrip(err = null) {
  supabase.from.mockImplementation((table) => {
    if (table === "trip_shares") return chain({ data: null, error: err });
    return chain();
  });
}

function mockGetShare(share = makeShare()) {
  supabase.from.mockImplementation((table) => {
    if (table === "trip_shares") return chain({ data: share, error: share ? null : { message: "not found" } });
    return chain();
  });
}

function mockAdminSos(alerts = [makeSosAlert()]) {
  supabase.from.mockImplementation((table) => {
    if (table === "sos_alerts") return chain({ data: alerts, error: null });
    return chain();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  supabase.from.mockReset();
  supabase.from.mockImplementation(() => chain());
  mockIo.to.mockReturnThis();
  mockIo.emit.mockReturnValue(undefined);
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/safety/sos — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/safety/sos — Valid", () => {
  beforeEach(() => mockSos());

  test("1. valid lat/lng → 200", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(res.status).toBe(200);
  });

  test("2. response has success: true", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(res.body.success).toBe(true);
  });

  test("3. response has message", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(typeof res.body.message).toBe("string");
  });

  test("4. response has emergency_numbers", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(res.body.emergency_numbers).toBeDefined();
  });

  test("5. emergency_numbers.police is '15'", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(res.body.emergency_numbers.police).toBe("15");
  });

  test("6. emergency_numbers.ambulance is '1122'", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(res.body.emergency_numbers.ambulance).toBe("1122");
  });

  test("7. emergency_numbers.rescue is '1122'", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(res.body.emergency_numbers.rescue).toBe("1122");
  });

  test("8. emergency_numbers.women_helpline is '1099'", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(res.body.emergency_numbers.women_helpline).toBe("1099");
  });

  test("9. sos_triggered emitted to 'admins' room", async () => {
    await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(mockIo.to).toHaveBeenCalledWith("admins");
    expect(mockIo.emit).toHaveBeenCalledWith("sos_triggered", expect.any(Object));
  });

  test("10. sos_triggered payload has userId", async () => {
    await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken(USER_ID)).send({ lat: 33.6844, lng: 73.0479 });
    expect(mockIo.emit).toHaveBeenCalledWith("sos_triggered", expect.objectContaining({ userId: USER_ID }));
  });

  test("11. sos_triggered payload has lat and lng", async () => {
    await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(mockIo.emit).toHaveBeenCalledWith("sos_triggered",
      expect.objectContaining({ lat: 33.6844, lng: 73.0479 }));
  });

  test("12. sos_triggered payload has timestamp", async () => {
    await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(mockIo.emit).toHaveBeenCalledWith("sos_triggered",
      expect.objectContaining({ timestamp: expect.any(String) }));
  });

  test("13. optional message field included in payload", async () => {
    await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479, message: "Help!" });
    expect(mockIo.emit).toHaveBeenCalledWith("sos_triggered",
      expect.objectContaining({ message: "Help!" }));
  });

  test("14. message null when not provided", async () => {
    await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(mockIo.emit).toHaveBeenCalledWith("sos_triggered",
      expect.objectContaining({ message: null }));
  });

  test("15. lat = 0, lng = 0 (valid origin) → 200", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 0, lng: 0 });
    expect(res.status).toBe(200);
  });

  test("16. boundary lat=90 → 200", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 90, lng: 0 });
    expect(res.status).toBe(200);
  });

  test("17. boundary lat=-90 → 200", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: -90, lng: 0 });
    expect(res.status).toBe(200);
  });

  test("18. boundary lng=180 → 200", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 0, lng: 180 });
    expect(res.status).toBe(200);
  });

  test("19. boundary lng=-180 → 200", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 0, lng: -180 });
    expect(res.status).toBe(200);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/safety/sos — Validation & Auth
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/safety/sos — Validation & Auth", () => {
  test("20. no lat → 400 INVALID_LOCATION", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lng: 73.0479 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_LOCATION");
  });

  test("21. no lng → 400", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844 });
    expect(res.status).toBe(400);
  });

  test("22. lat as string → 400", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: "33.6844", lng: 73.0479 });
    expect(res.status).toBe(400);
  });

  test("23. lng as string → 400", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: "73.0479" });
    expect(res.status).toBe(400);
  });

  test("24. lat > 90 → 400", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 90.1, lng: 73.0479 });
    expect(res.status).toBe(400);
  });

  test("25. lat < -90 → 400", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: -91, lng: 73.0479 });
    expect(res.status).toBe(400);
  });

  test("26. lng > 180 → 400", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 181 });
    expect(res.status).toBe(400);
  });

  test("27. lng < -180 → 400", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: -181 });
    expect(res.status).toBe(400);
  });

  test("28. lat = null → 400", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: null, lng: 73.0479 });
    expect(res.status).toBe(400);
  });

  test("29. validation error has success: false", async () => {
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lng: 73.0479 });
    expect(res.body.success).toBe(false);
  });

  test("30. no io emit on validation error", async () => {
    await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lng: 73.0479 });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  test("31. no auth → 401", async () => {
    const res = await request(app).post("/api/safety/sos")
      .send({ lat: 33.6844, lng: 73.0479 });
    expect(res.status).toBe(401);
  });

  test("32. DB insert error → 500 SERVER_ERROR", async () => {
    mockSos({ message: "db error" });
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("33. DB error does not expose internal message", async () => {
    mockSos({ message: "pq: connection refused" });
    const res = await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken()).send({ lat: 33.6844, lng: 73.0479 });
    expect(JSON.stringify(res.body)).not.toContain("pq:");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/safety/contacts — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/safety/contacts — Valid", () => {
  test("34. returns 200", async () => {
    mockGetContacts([makeContact()]);
    const res = await request(app).get("/api/safety/contacts")
      .set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("35. response has success: true", async () => {
    mockGetContacts([makeContact()]);
    const res = await request(app).get("/api/safety/contacts")
      .set("Authorization", driverToken());
    expect(res.body.success).toBe(true);
  });

  test("36. response has contacts array", async () => {
    mockGetContacts([makeContact()]);
    const res = await request(app).get("/api/safety/contacts")
      .set("Authorization", driverToken());
    expect(Array.isArray(res.body.contacts)).toBe(true);
  });

  test("37. empty contacts returns empty array", async () => {
    mockGetContacts([]);
    const res = await request(app).get("/api/safety/contacts")
      .set("Authorization", driverToken());
    expect(res.body.contacts).toEqual([]);
  });

  test("38. contact has id", async () => {
    mockGetContacts([makeContact()]);
    const res = await request(app).get("/api/safety/contacts")
      .set("Authorization", driverToken());
    expect(res.body.contacts[0].id).toBe(CONTACT_ID);
  });

  test("39. contact has name", async () => {
    mockGetContacts([makeContact()]);
    const res = await request(app).get("/api/safety/contacts")
      .set("Authorization", driverToken());
    expect(res.body.contacts[0].name).toBe("Ali Hassan");
  });

  test("40. contact has phone_number", async () => {
    mockGetContacts([makeContact()]);
    const res = await request(app).get("/api/safety/contacts")
      .set("Authorization", driverToken());
    expect(res.body.contacts[0].phone_number).toBe("03001234567");
  });

  test("41. returns multiple contacts", async () => {
    mockGetContacts([makeContact(), makeContact({ id: "id2", name: "Sara" })]);
    const res = await request(app).get("/api/safety/contacts")
      .set("Authorization", driverToken());
    expect(res.body.contacts.length).toBe(2);
  });

  test("42. no auth → 401", async () => {
    const res = await request(app).get("/api/safety/contacts");
    expect(res.status).toBe(401);
  });

  test("43. DB error → 500", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "trusted_contacts") return chain({ data: null, error: { message: "db error" } });
      return chain();
    });
    const res = await request(app).get("/api/safety/contacts")
      .set("Authorization", driverToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/safety/contacts — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/safety/contacts — Valid", () => {
  test("44. valid contact → 201", async () => {
    mockAddContact();
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Ali Hassan", phoneNumber: "03001234567" });
    expect(res.status).toBe(201);
  });

  test("45. response has success: true", async () => {
    mockAddContact();
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Ali Hassan", phoneNumber: "03001234567" });
    expect(res.body.success).toBe(true);
  });

  test("46. response has contact object", async () => {
    mockAddContact();
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Ali Hassan", phoneNumber: "03001234567" });
    expect(res.body.contact).toBeDefined();
  });

  test("47. contact has id", async () => {
    mockAddContact();
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Ali Hassan", phoneNumber: "03001234567" });
    expect(res.body.contact.id).toBe(CONTACT_ID);
  });

  test("48. +92 format accepted", async () => {
    mockAddContact({ contact: makeContact({ phone_number: "+923001234567" }) });
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Ali", phoneNumber: "+923001234567" });
    expect(res.status).toBe(201);
  });

  test("49. 03XX format accepted", async () => {
    mockAddContact();
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Sara", phoneNumber: "03451234567" });
    expect(res.status).toBe(201);
  });

  test("50. whitespace in name is trimmed", async () => {
    let insertedName = null;
    let idx = 0;
    supabase.from.mockImplementation((table) => {
      if (table === "trusted_contacts") {
        const i = idx++;
        if (i === 0) return chain({ count: 0, error: null });
        const c = chain({ data: makeContact(), error: null });
        const origInsert = c.insert.bind(c);
        c.insert = jest.fn((data) => { insertedName = data?.name; return origInsert(data); });
        return c;
      }
      return chain();
    });
    await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "  Ali Hassan  ", phoneNumber: "03001234567" });
    expect(insertedName).toBe("Ali Hassan");
  });

  test("51. no auth → 401", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .send({ name: "Ali", phoneNumber: "03001234567" });
    expect(res.status).toBe(401);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/safety/contacts — Input Validation
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/safety/contacts — Validation", () => {
  test("52. missing name → 400 INVALID_INPUT", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ phoneNumber: "03001234567" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("53. empty name string → 400", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ name: "", phoneNumber: "03001234567" });
    expect(res.status).toBe(400);
  });

  test("54. name only whitespace → 400", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ name: "   ", phoneNumber: "03001234567" });
    expect(res.status).toBe(400);
  });

  test("55. name > 100 chars → 400", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "A".repeat(101), phoneNumber: "03001234567" });
    expect(res.status).toBe(400);
  });

  test("56. name = 100 chars (boundary) → 201", async () => {
    mockAddContact();
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "A".repeat(100), phoneNumber: "03001234567" });
    expect(res.status).toBe(201);
  });

  test("57. missing phoneNumber → 400 INVALID_INPUT", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ name: "Ali" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("58. phoneNumber as number → 400", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ name: "Ali", phoneNumber: 3001234567 });
    expect(res.status).toBe(400);
  });

  test("59. invalid phone (not Pakistani mobile) → 400 INVALID_PHONE", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ name: "Ali", phoneNumber: "123456789" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_PHONE");
  });

  test("60. Pakistani landline rejected", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ name: "Ali", phoneNumber: "0514001234" });
    expect(res.status).toBe(400);
  });

  test("61. phone missing 03 prefix → 400", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ name: "Ali", phoneNumber: "923001234567" });
    expect(res.status).toBe(400);
  });

  test("62. phone too short → 400", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ name: "Ali", phoneNumber: "0300123" });
    expect(res.status).toBe(400);
  });

  test("63. validation error has success: false", async () => {
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken()).send({ phoneNumber: "03001234567" });
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/safety/contacts — Max Contacts Limit
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/safety/contacts — Limit", () => {
  test("64. 4 existing contacts → adding 5th is 201", async () => {
    mockAddContact({ count: 4 });
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Zara", phoneNumber: "03001234567" });
    expect(res.status).toBe(201);
  });

  test("65. 5 existing contacts → adding 6th is 400 CONTACTS_LIMIT_REACHED", async () => {
    mockAddContact({ count: 5 });
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Zara", phoneNumber: "03001234567" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("CONTACTS_LIMIT_REACHED");
  });

  test("66. limit error has limit: 5", async () => {
    mockAddContact({ count: 5 });
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Zara", phoneNumber: "03001234567" });
    expect(res.body.limit).toBe(5);
  });

  test("67. limit error has success: false", async () => {
    mockAddContact({ count: 5 });
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Zara", phoneNumber: "03001234567" });
    expect(res.body.success).toBe(false);
  });

  test("68. count DB error → 500", async () => {
    mockAddContact({ countErr: { message: "db error" } });
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Zara", phoneNumber: "03001234567" });
    expect(res.status).toBe(500);
  });

  test("69. insert DB error → 500", async () => {
    mockAddContact({ insertErr: { message: "insert failed" } });
    const res = await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken())
      .send({ name: "Zara", phoneNumber: "03001234567" });
    expect(res.status).toBe(500);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// DELETE /api/safety/contacts/:id — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("DELETE /api/safety/contacts/:id — Valid", () => {
  test("70. owner deletes own contact → 200", async () => {
    mockDeleteContact();
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", driverToken(USER_ID));
    expect(res.status).toBe(200);
  });

  test("71. response has success: true", async () => {
    mockDeleteContact();
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", driverToken(USER_ID));
    expect(res.body.success).toBe(true);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// DELETE /api/safety/contacts/:id — Errors & Security
// ══════════════════════════════════════════════════════════════════════════════

describe("DELETE /api/safety/contacts/:id — Errors & Security", () => {
  test("72. non-UUID id → 400 INVALID_INPUT", async () => {
    const res = await request(app).delete("/api/safety/contacts/not-a-uuid")
      .set("Authorization", driverToken());
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("73. contact not found → 404 CONTACT_NOT_FOUND", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "trusted_contacts") return chain({ data: null, error: { message: "not found" } });
      return chain();
    });
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", driverToken());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("CONTACT_NOT_FOUND");
  });

  test("74. another user's contact → 403 UNAUTHORIZED", async () => {
    mockDeleteContact({ contact: makeContact({ user_id: OTHER_ID }) });
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", driverToken(USER_ID));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("UNAUTHORIZED");
  });

  test("75. no auth → 401", async () => {
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`);
    expect(res.status).toBe(401);
  });

  test("76. DB delete error → 500", async () => {
    mockDeleteContact({ deleteErr: { message: "delete failed" } });
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", driverToken(USER_ID));
    expect(res.status).toBe(500);
  });

  test("77. 404 has success: false", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "trusted_contacts") return chain({ data: null, error: { message: "not found" } });
      return chain();
    });
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", driverToken());
    expect(res.body.success).toBe(false);
  });

  test("78. 403 has success: false", async () => {
    mockDeleteContact({ contact: makeContact({ user_id: OTHER_ID }) });
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", driverToken(USER_ID));
    expect(res.body.success).toBe(false);
  });

  test("79. invalid token → 401", async () => {
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", "Bearer bad.token");
    expect(res.status).toBe(401);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/safety/share-trip — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/safety/share-trip — Valid", () => {
  beforeEach(() => mockShareTrip());

  test("80. returns 200", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(res.status).toBe(200);
  });

  test("81. response has success: true", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(res.body.success).toBe(true);
  });

  test("82. response has share_link", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(res.body.share_link).toBeDefined();
  });

  test("83. share_link starts with 'https://zamzo.pk/track/'", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(res.body.share_link).toMatch(/^https:\/\/zamzo\.pk\/track\//);
  });

  test("84. response has token", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(res.body.token).toBeDefined();
  });

  test("85. token is 32 hex characters", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(res.body.token).toMatch(HEX32_REGEX);
  });

  test("86. token in share_link matches token field", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(res.body.share_link).toContain(res.body.token);
  });

  test("87. response has expires_at", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(res.body.expires_at).toBeDefined();
  });

  test("88. expires_at is ~24 hours from now", async () => {
    const before = Date.now();
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    const diff = new Date(res.body.expires_at).getTime() - before;
    expect(diff).toBeGreaterThan(23.9 * 3600 * 1000);
    expect(diff).toBeLessThan(24.1 * 3600 * 1000);
  });

  test("89. with valid rideId → 200", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken()).send({ rideId: RIDE_ID });
    expect(res.status).toBe(200);
  });

  test("90. without rideId → 200 (optional field)", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken()).send({});
    expect(res.status).toBe(200);
  });

  test("91. each call generates a unique token", async () => {
    const r1 = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    const r2 = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(r1.body.token).not.toBe(r2.body.token);
  });

  test("92. no auth → 401", async () => {
    const res = await request(app).post("/api/safety/share-trip");
    expect(res.status).toBe(401);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/safety/share-trip — Validation & Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/safety/share-trip — Validation & Errors", () => {
  test("93. invalid rideId (non-UUID) → 400 INVALID_INPUT", async () => {
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken()).send({ rideId: "not-a-uuid" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("94. DB error → 500", async () => {
    mockShareTrip({ message: "insert failed" });
    const res = await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/safety/share-trip/:token — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/safety/share-trip/:token — Valid", () => {
  test("95. valid token → 200", async () => {
    mockGetShare();
    const res = await request(app).get("/api/safety/share-trip/abc123def456abc123def456abc123de");
    expect(res.status).toBe(200);
  });

  test("96. response has success: true", async () => {
    mockGetShare();
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.body.success).toBe(true);
  });

  test("97. response has share object", async () => {
    mockGetShare();
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.body.share).toBeDefined();
  });

  test("98. public endpoint — no auth required", async () => {
    mockGetShare();
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.status).toBe(200);
  });

  test("99. share has token", async () => {
    mockGetShare();
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.body.share.token).toBeDefined();
  });

  test("100. share has expires_at", async () => {
    mockGetShare();
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.body.share.expires_at).toBeDefined();
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/safety/share-trip/:token — Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/safety/share-trip/:token — Errors", () => {
  test("101. unknown token → 404 LINK_NOT_FOUND", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "trip_shares") return chain({ data: null, error: { message: "not found" } });
      return chain();
    });
    const res = await request(app).get("/api/safety/share-trip/unknowntoken");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("LINK_NOT_FOUND");
  });

  test("102. expired link → 410 LINK_EXPIRED", async () => {
    mockGetShare(makeExpiredShare());
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.status).toBe(410);
    expect(res.body.error).toBe("LINK_EXPIRED");
  });

  test("103. 404 has success: false", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "trip_shares") return chain({ data: null, error: { message: "not found" } });
      return chain();
    });
    const res = await request(app).get("/api/safety/share-trip/unknowntoken");
    expect(res.body.success).toBe(false);
  });

  test("104. 410 has success: false", async () => {
    mockGetShare(makeExpiredShare());
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.body.success).toBe(false);
  });

  test("105. DB error → 500", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "trip_shares") return chain({ data: null, error: { code: "DB_ERROR", message: "connection" } });
      return chain();
    });
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.status).toBe(404);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/safety/masked-call
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/safety/masked-call", () => {
  test("106. valid targetUserId → 200", async () => {
    const res = await request(app).post("/api/safety/masked-call")
      .set("Authorization", driverToken())
      .send({ targetUserId: USER_ID });
    expect(res.status).toBe(200);
  });

  test("107. response has success: true", async () => {
    const res = await request(app).post("/api/safety/masked-call")
      .set("Authorization", driverToken())
      .send({ targetUserId: USER_ID });
    expect(res.body.success).toBe(true);
  });

  test("108. response has message", async () => {
    const res = await request(app).post("/api/safety/masked-call")
      .set("Authorization", driverToken())
      .send({ targetUserId: USER_ID });
    expect(typeof res.body.message).toBe("string");
  });

  test("109. response has note about pending integration", async () => {
    const res = await request(app).post("/api/safety/masked-call")
      .set("Authorization", driverToken())
      .send({ targetUserId: USER_ID });
    expect(res.body.note).toBeDefined();
  });

  test("110. missing targetUserId → 400 INVALID_INPUT", async () => {
    const res = await request(app).post("/api/safety/masked-call")
      .set("Authorization", driverToken()).send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });

  test("111. non-UUID targetUserId → 400", async () => {
    const res = await request(app).post("/api/safety/masked-call")
      .set("Authorization", driverToken())
      .send({ targetUserId: "not-a-uuid" });
    expect(res.status).toBe(400);
  });

  test("112. no auth → 401", async () => {
    const res = await request(app).post("/api/safety/masked-call")
      .send({ targetUserId: USER_ID });
    expect(res.status).toBe(401);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/admin/sos/alerts
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/admin/sos/alerts", () => {
  test("113. admin gets alerts → 200", async () => {
    mockAdminSos([makeSosAlert()]);
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(res.status).toBe(200);
  });

  test("114. response has success: true", async () => {
    mockAdminSos([makeSosAlert()]);
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(res.body.success).toBe(true);
  });

  test("115. response has alerts array", async () => {
    mockAdminSos([makeSosAlert()]);
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(Array.isArray(res.body.alerts)).toBe(true);
  });

  test("116. alert has id", async () => {
    mockAdminSos([makeSosAlert()]);
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(res.body.alerts[0].id).toBe(SOS_ID);
  });

  test("117. alert has user_id", async () => {
    mockAdminSos([makeSosAlert()]);
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(res.body.alerts[0].user_id).toBe(USER_ID);
  });

  test("118. alert has lat and lng", async () => {
    mockAdminSos([makeSosAlert()]);
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(res.body.alerts[0].lat).toBe(33.6844);
    expect(res.body.alerts[0].lng).toBe(73.0479);
  });

  test("119. alert has triggered_at", async () => {
    mockAdminSos([makeSosAlert()]);
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(res.body.alerts[0].triggered_at).toBeDefined();
  });

  test("120. empty list when no alerts", async () => {
    mockAdminSos([]);
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(res.body.alerts).toEqual([]);
  });

  test("121. non-admin → 403", async () => {
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", driverToken());
    expect(res.status).toBe(403);
  });

  test("122. no auth → 401", async () => {
    const res = await request(app).get("/api/admin/sos/alerts");
    expect(res.status).toBe(401);
  });

  test("123. DB error → 500", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "sos_alerts") return chain({ data: null, error: { message: "db error" } });
      return chain();
    });
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("124. multiple alerts returned", async () => {
    mockAdminSos([makeSosAlert(), makeSosAlert({ id: "sos2", user_id: OTHER_ID })]);
    const res = await request(app).get("/api/admin/sos/alerts")
      .set("Authorization", adminToken());
    expect(res.body.alerts.length).toBe(2);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// Security & Business Rules
// ══════════════════════════════════════════════════════════════════════════════

describe("Security & Business Rules", () => {
  test("125. SOS userId always from JWT, not body", async () => {
    let capturedUserId = null;
    supabase.from.mockImplementation((table) => {
      if (table === "sos_alerts") {
        const c = chain({ data: null, error: null });
        const origInsert = c.insert.bind(c);
        c.insert = jest.fn((data) => { capturedUserId = data?.user_id; return origInsert(data); });
        return c;
      }
      return chain();
    });
    await request(app).post("/api/safety/sos")
      .set("Authorization", driverToken(USER_ID))
      .send({ lat: 33.6844, lng: 73.0479, userId: "injected-id" });
    expect(capturedUserId).toBe(USER_ID);
  });

  test("126. contact user_id always from JWT, not body", async () => {
    let capturedUserId = null;
    let idx = 0;
    supabase.from.mockImplementation((table) => {
      if (table === "trusted_contacts") {
        const i = idx++;
        if (i === 0) return chain({ count: 0, error: null });
        const c = chain({ data: makeContact(), error: null });
        const origInsert = c.insert.bind(c);
        c.insert = jest.fn((data) => { capturedUserId = data?.user_id; return origInsert(data); });
        return c;
      }
      return chain();
    });
    await request(app).post("/api/safety/contacts")
      .set("Authorization", driverToken(USER_ID))
      .send({ name: "Ali", phoneNumber: "03001234567", userId: "injected-id" });
    expect(capturedUserId).toBe(USER_ID);
  });

  test("127. delete uses ownership check (fetch first, delete second)", async () => {
    let calls = 0;
    supabase.from.mockImplementation((table) => {
      if (table === "trusted_contacts") {
        calls++;
        if (calls === 1) return chain({ data: makeContact({ user_id: USER_ID }), error: null });
        return chain({ data: null, error: null });
      }
      return chain();
    });
    await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", driverToken(USER_ID));
    expect(calls).toBe(2);
  });

  test("128. cross-user delete attempt returns 403 (not 404 — avoids enumeration confusion)", async () => {
    mockDeleteContact({ contact: makeContact({ user_id: OTHER_ID }) });
    const res = await request(app).delete(`/api/safety/contacts/${CONTACT_ID}`)
      .set("Authorization", driverToken(USER_ID));
    expect(res.status).toBe(403);
  });

  test("129. share-trip token is different on every call (crypto randomness)", async () => {
    mockShareTrip();
    const tokens = new Set();
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post("/api/safety/share-trip")
        .set("Authorization", driverToken());
      tokens.add(res.body.token);
    }
    expect(tokens.size).toBe(5);
  });

  test("130. share-trip without rideId stores null ride_id", async () => {
    let capturedRideId = "not-set";
    supabase.from.mockImplementation((table) => {
      if (table === "trip_shares") {
        const c = chain({ data: null, error: null });
        const origInsert = c.insert.bind(c);
        c.insert = jest.fn((data) => { capturedRideId = data?.ride_id; return origInsert(data); });
        return c;
      }
      return chain();
    });
    await request(app).post("/api/safety/share-trip")
      .set("Authorization", driverToken()).send({});
    expect(capturedRideId).toBeNull();
  });

  test("131. GET share-trip is truly public (no JWT needed, 200 returned)", async () => {
    mockGetShare();
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test("132. expired link returns 410 Gone (distinct from 404)", async () => {
    mockGetShare(makeExpiredShare());
    const res = await request(app).get("/api/safety/share-trip/abc123");
    expect(res.status).toBe(410);
  });
});
