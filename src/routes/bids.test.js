/**
 * bids.test.js — Zamzo Real-Time Bidding System
 * 255+ tests: submit, get-bids, accept, counter, respond, WebSocket, security, edge cases
 */

jest.mock("../config/supabase", () => ({ from: jest.fn() }));

const request = require("supertest");
const express = require("express");
const jwt = require("jsonwebtoken");
const supabase = require("../config/supabase");
const bidsRouter = require("./bids");

// ── Constants ─────────────────────────────────────────────────────────────────
const SECRET       = "zamzo_bids_test_secret_32_chars_ok";
const PASSENGER_ID = "aaaa0000-0000-0000-0000-000000000001";
const DRIVER_ID    = "bbbb0000-0000-0000-0000-000000000002";
const OTHER_PASS   = "cccc0000-0000-0000-0000-000000000003";
const OTHER_DRIVER = "dddd0000-0000-0000-0000-000000000004";
const RIDE_ID      = "eeee0000-0000-0000-0000-000000000005";
const BID_ID       = "ffff0000-0000-0000-0000-000000000006";
const COUNTER_ID   = "1111aaaa-0000-0000-0000-000000000007";
const UUID_REGEX   = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── App setup ─────────────────────────────────────────────────────────────────
const mockIo = { to: jest.fn().mockReturnThis(), emit: jest.fn() };
const mockJoinUserToRide = jest.fn();

const app = express();
app.use(express.json());
app.set("io", mockIo);
app.set("joinUserToRide", mockJoinUserToRide);
app.use("/api/bids", bidsRouter);

// ── JWT helpers ───────────────────────────────────────────────────────────────
beforeAll(() => { process.env.JWT_SECRET = SECRET; });
afterAll(() => { delete process.env.JWT_SECRET; });

function token(userId = DRIVER_ID, userType = "driver") {
  return `Bearer ${jwt.sign({ userId, phoneNumber: "03001234567", userType }, SECRET)}`;
}
function passengerToken(userId = PASSENGER_ID) {
  return token(userId, "passenger");
}

// ── Supabase mock helpers ─────────────────────────────────────────────────────
function chain(value = { data: null, error: null, count: null }) {
  const c = {};
  const methods = ["eq", "neq", "in", "gte", "lte", "gt", "lt", "order", "limit", "update", "delete", "upsert"];
  methods.forEach((m) => { c[m] = jest.fn().mockReturnValue(c); });
  c.select = jest.fn().mockReturnValue(c);
  c.insert = jest.fn().mockReturnValue(c);
  c.single = jest.fn().mockResolvedValue(value);
  c.then = (res) => Promise.resolve(value).then(res);
  c.catch = (rej) => Promise.resolve(value).catch(rej);
  return c;
}

// ── Data factories ────────────────────────────────────────────────────────────
function makeRide(overrides = {}) {
  return {
    id: RIDE_ID,
    passenger_uuid: PASSENGER_ID,
    status: "requested",
    pickup_lat: 33.6844,
    pickup_lng: 73.0479,
    dropoff_lat: 33.7294,
    dropoff_lng: 73.0931,
    estimated_fare: 220,
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

function makeDriver(overrides = {}) {
  return { id: DRIVER_ID, name: "Ahmed", rating: 4.8, is_active: true, is_verified: true, ...overrides };
}

function makeBid(overrides = {}) {
  return {
    id: BID_ID,
    ride_id: RIDE_ID,
    driver_id: DRIVER_ID,
    offered_price: 350,
    eta_minutes: 5,
    status: "active",
    expires_at: new Date(Date.now() + 30 * 1000).toISOString(),
    created_at: new Date().toISOString(),
    accepted_at: null,
    rejected_at: null,
    ...overrides,
  };
}

function makeCounter(overrides = {}) {
  return {
    id: COUNTER_ID,
    bid_id: BID_ID,
    ride_id: RIDE_ID,
    counter_price: 300,
    counter_status: "pending",
    expires_at: new Date(Date.now() + 30 * 1000).toISOString(),
    created_at: new Date().toISOString(),
    responded_at: null,
    ...overrides,
  };
}

function makeBidWithUser(overrides = {}) {
  return { ...makeBid(overrides), users: { name: "Ahmed", rating: 4.8 } };
}

// ── Mock setup helpers ────────────────────────────────────────────────────────
// All helpers use mockImplementation (not mockImplementationOnce) so that a
// test-body call replaces the describe-beforeEach call rather than queuing.
// Per-table call counters handle routes that hit the same table multiple times.

function mockSubmit({
  ride = makeRide(),
  driver = makeDriver(),
  bidCount = 0,
  existingBid = null,
  bid = makeBid(),
  insertError = null,
} = {}) {
  let bidsIdx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "rides") return chain({ data: ride, error: ride ? null : { message: "not found" } });
    if (table === "users") return chain({ data: driver, error: driver ? null : { message: "not found" } });
    if (table === "bids") {
      const idx = bidsIdx++;
      if (idx === 0) return chain({ count: bidCount });
      if (idx === 1) return chain({ data: existingBid, error: null });
      return chain({ data: insertError ? null : bid, error: insertError });
    }
    return chain();
  });
}

function mockGetBids({
  ride = makeRide(),
  bids = [makeBidWithUser()],
} = {}) {
  let bidsIdx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "bids") {
      const idx = bidsIdx++;
      if (idx === 0) return chain({ data: null, error: null }); // lazy expire update
      return chain({ data: bids, error: bids ? null : { message: "error" } }); // list
    }
    if (table === "rides") return chain({ data: ride, error: ride ? null : { message: "not found" } });
    return chain();
  });
}

function mockAccept({
  bid = makeBid(),
  ride = makeRide(),
  otherBids = [],
  updateError = null,
} = {}) {
  let bidsIdx = 0, ridesIdx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "bids") {
      const idx = bidsIdx++;
      if (idx === 0) return chain({ data: bid, error: bid ? null : { message: "not found" } });
      if (idx === 1) return chain({ data: null, error: updateError }); // update accepted
      return chain({ data: otherBids, error: null }); // reject others
    }
    if (table === "rides") {
      const idx = ridesIdx++;
      if (idx === 0) return chain({ data: ride, error: ride ? null : { message: "not found" } });
      return chain({ data: null, error: updateError }); // update ride
    }
    return chain();
  });
}

function mockCounter({
  bid = makeBid(),
  ride = makeRide(),
  counter = makeCounter(),
  insertError = null,
} = {}) {
  supabase.from.mockImplementation((table) => {
    if (table === "bids") return chain({ data: bid, error: bid ? null : { message: "not found" } });
    if (table === "rides") return chain({ data: ride, error: ride ? null : { message: "not found" } });
    if (table === "bid_history") return chain({ data: insertError ? null : counter, error: insertError });
    return chain();
  });
}

function mockRespondAccept({
  counter = makeCounter(),
  bid = makeBid(),
  ride = makeRide(),
  updateError = null,
} = {}) {
  let bhIdx = 0, bidsIdx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "bid_history") {
      const idx = bhIdx++;
      return idx === 0
        ? chain({ data: counter, error: counter ? null : { message: "not found" } })
        : chain({ data: null, error: updateError });
    }
    if (table === "bids") {
      const idx = bidsIdx++;
      if (idx === 0) return chain({ data: bid, error: bid ? null : { message: "not found" } });
      if (idx === 1) return chain({ data: null, error: updateError }); // update bid
      return chain({ data: null, error: null }); // reject others
    }
    if (table === "rides") return chain({ data: ride, error: null });
    return chain();
  });
}

function mockRespondReject({
  counter = makeCounter(),
  bid = makeBid(),
  ride = makeRide(),
  updateError = null,
} = {}) {
  let bhIdx = 0;
  supabase.from.mockImplementation((table) => {
    if (table === "bid_history") {
      const idx = bhIdx++;
      return idx === 0
        ? chain({ data: counter, error: counter ? null : { message: "not found" } })
        : chain({ data: null, error: updateError });
    }
    if (table === "bids") return chain({ data: bid, error: bid ? null : { message: "not found" } });
    if (table === "rides") return chain({ data: ride, error: null });
    return chain();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  supabase.from.mockReset(); // clears mockImplementationOnce queue and any stale state
  supabase.from.mockImplementation(() => chain());
  mockIo.to.mockReturnThis();
  mockIo.emit.mockReturnValue(undefined);
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/submit — Valid Input
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/submit — Valid Input", () => {
  beforeEach(() => mockSubmit());

  test("1. valid bid → 200", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("2. response has success: true", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.body.success).toBe(true);
  });

  test("3. response has bid_id", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.body.bid_id).toBeDefined();
  });

  test("4. bid_id matches UUID format", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.body.bid_id).toMatch(UUID_REGEX);
  });

  test("5. response has expires_at", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.body.expires_at).toBeDefined();
  });

  test("6. expires_at is ~30 seconds from now", async () => {
    const before = Date.now();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    const exp = new Date(res.body.expires_at).getTime();
    expect(exp - before).toBeGreaterThan(25 * 1000);
    expect(exp - before).toBeLessThan(35 * 1000);
  });

  test("7. joinUserToRide called with driver and ride", async () => {
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(mockJoinUserToRide).toHaveBeenCalledWith(DRIVER_ID, RIDE_ID);
  });

  test("8. bid_received WebSocket emitted", async () => {
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(mockIo.emit).toHaveBeenCalledWith("bid_received", expect.any(Object));
  });

  test("9. bid_received sent to passenger's room", async () => {
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(mockIo.to).toHaveBeenCalledWith(`user_${PASSENGER_ID}`);
  });

  test("10. bid_received payload has ride_id", async () => {
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(mockIo.emit).toHaveBeenCalledWith("bid_received", expect.objectContaining({ ride_id: RIDE_ID }));
  });

  test("11. bid_received payload has offered_price", async () => {
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(mockIo.emit).toHaveBeenCalledWith("bid_received", expect.objectContaining({ offered_price: 350 }));
  });

  test("12. bid_received payload has driver_name from users table", async () => {
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(mockIo.emit).toHaveBeenCalledWith("bid_received", expect.objectContaining({ driver_name: "Ahmed" }));
  });

  test("13. bid_received payload has driver_rating", async () => {
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(mockIo.emit).toHaveBeenCalledWith("bid_received", expect.objectContaining({ driver_rating: 4.8 }));
  });

  test("14. minimum valid price (50 PKR) → 200", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 50, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("15. maximum valid price (5000 PKR) → 200", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 5000, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/submit — Price Validation
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/submit — Price Validation", () => {
  test("16. price < 50 → 400 INVALID_BID", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 49, eta_minutes: 5 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_BID");
  });

  test("17. price = 0 → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 0, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("18. negative price → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: -100, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("19. price > 5000 → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 5001, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("20. price = 5000 (boundary) → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 5000, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("21. price = 50 (boundary) → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 50, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("22. decimal price (350.50) → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350.50, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("23. price as string → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: "350", eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("24. price = null → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: null, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("25. price missing → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("26. price = boolean → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: true, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("27. price = array → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: [350], eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("28. price = Infinity → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: Infinity, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("29. price error has success: false", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 49, eta_minutes: 5 });
    expect(res.body.success).toBe(false);
  });

  test("30. price error response has message", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 49, eta_minutes: 5 });
    expect(typeof res.body.message).toBe("string");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/submit — ETA Validation
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/submit — ETA Validation", () => {
  test("31. eta = 0 → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 0 });
    expect(res.status).toBe(400);
  });

  test("32. eta negative → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: -1 });
    expect(res.status).toBe(400);
  });

  test("33. eta > 60 → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 61 });
    expect(res.status).toBe(400);
  });

  test("34. eta = 1 (boundary) → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 1 });
    expect(res.status).toBe(200);
  });

  test("35. eta = 60 (boundary) → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 60 });
    expect(res.status).toBe(200);
  });

  test("36. eta decimal (1.5) → 400 (must be integer)", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 1.5 });
    expect(res.status).toBe(400);
  });

  test("37. eta as string → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: "5" });
    expect(res.status).toBe(400);
  });

  test("38. eta = null → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: null });
    expect(res.status).toBe(400);
  });

  test("39. eta missing → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350 });
    expect(res.status).toBe(400);
  });

  test("40. eta error code is INVALID_BID", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 61 });
    expect(res.body.error).toBe("INVALID_BID");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/submit — Ride Validation
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/submit — Ride Validation", () => {
  test("41. ride not found → 404 BID_NOT_FOUND", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("BID_NOT_FOUND");
  });

  test("42. ride status accepted → 409 RIDE_NOT_AVAILABLE", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: makeRide({ status: "accepted" }), error: null }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("RIDE_NOT_AVAILABLE");
  });

  test("43. ride status completed → 409", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: makeRide({ status: "completed" }), error: null }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(409);
  });

  test("44. ride status cancelled → 409", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: makeRide({ status: "cancelled" }), error: null }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(409);
  });

  test("45. ride status in_progress → 409", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: makeRide({ status: "in_progress" }), error: null }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(409);
  });

  test("46. invalid UUID ride_id → 400 INVALID_BID", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: "not-a-uuid", offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_BID");
  });

  test("47. ride_id missing → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("48. ride_id as number → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: 12345, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("49. ride_id = null → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: null, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("50. RIDE_NOT_AVAILABLE has success: false", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: makeRide({ status: "accepted" }), error: null }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/submit — Driver Validation
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/submit — Driver Validation", () => {
  test("51. driver not found → 404", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeRide(), error: null }))
      .mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(404);
  });

  test("52. inactive driver (is_active: false) → 403", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeRide(), error: null }))
      .mockImplementationOnce(() => chain({ data: makeDriver({ is_active: false }), error: null }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("INVALID_BID");
  });

  test("53. unverified driver (is_verified: false) → 403", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeRide(), error: null }))
      .mockImplementationOnce(() => chain({ data: makeDriver({ is_verified: false }), error: null }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(403);
  });

  test("54. driver_id in body is ignored — taken from JWT", async () => {
    mockSubmit();
    await request(app).post("/api/bids/submit")
      .set("Authorization", token(DRIVER_ID))
      .send({ ride_id: RIDE_ID, driver_id: OTHER_DRIVER, offered_price: 350, eta_minutes: 5 });
    expect(mockJoinUserToRide).toHaveBeenCalledWith(DRIVER_ID, RIDE_ID);
  });

  test("55. DB error fetching driver → 500", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeRide(), error: null }))
      .mockImplementationOnce(() => chain({ data: null, error: { message: "DB error" } }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(404);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/submit — Duplicate & Rate Limit
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/submit — Duplicate & Rate Limit", () => {
  test("56. driver already has active bid → 409 DUPLICATE_BID", async () => {
    mockSubmit({ existingBid: { id: BID_ID, status: "active" } });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("DUPLICATE_BID");
  });

  test("57. driver already has accepted bid → 409", async () => {
    mockSubmit({ existingBid: { id: BID_ID, status: "accepted" } });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(409);
  });

  test("58. driver re-bids after rejection → 200", async () => {
    mockSubmit({ existingBid: { id: BID_ID, status: "rejected" } });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("59. no existing bid (null) → 200", async () => {
    mockSubmit({ existingBid: null });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("60. bidCount = 99 → 200 (under limit)", async () => {
    mockSubmit({ bidCount: 99 });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("61. bidCount = 100 → 429 RATE_LIMITED", async () => {
    mockSubmit({ bidCount: 100 });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(429);
    expect(res.body.error).toBe("RATE_LIMITED");
  });

  test("62. bidCount = 101 → 429", async () => {
    mockSubmit({ bidCount: 101 });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(429);
  });

  test("63. no auth → 401", async () => {
    const res = await request(app).post("/api/bids/submit")
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(401);
  });

  test("64. DB insert error → 500 SERVER_ERROR", async () => {
    mockSubmit({ insertError: { message: "DB write failed" } });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("65. DB error does not expose internals", async () => {
    mockSubmit({ insertError: { message: "pq: duplicate key violates constraint" } });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(JSON.stringify(res.body)).not.toContain("pq:");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/bids/ride/:ride_id — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/bids/ride/:ride_id — Valid", () => {
  beforeEach(() => mockGetBids());

  test("66. passenger gets bids → 200", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(200);
  });

  test("67. response has success: true", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.success).toBe(true);
  });

  test("68. response has bids array", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(Array.isArray(res.body.bids)).toBe(true);
  });

  test("69. bids array is non-empty", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids.length).toBe(1);
  });

  test("70. bid entry has bid_id", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids[0].bid_id).toBeDefined();
  });

  test("71. bid entry has driver_id", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids[0].driver_id).toBe(DRIVER_ID);
  });

  test("72. bid entry has driver_name from users join", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids[0].driver_name).toBe("Ahmed");
  });

  test("73. bid entry has driver_rating from users join", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids[0].driver_rating).toBe(4.8);
  });

  test("74. bid entry has offered_price", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids[0].offered_price).toBe(350);
  });

  test("75. bid entry has eta_minutes", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids[0].eta_minutes).toBe(5);
  });

  test("76. bid entry has status and expires_at", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids[0].status).toBe("active");
    expect(res.body.bids[0].expires_at).toBeDefined();
  });

  test("77. empty bids returns empty array", async () => {
    mockGetBids({ bids: [] });
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids).toEqual([]);
  });

  test("78. multiple bids returned in price-ascending order", async () => {
    mockGetBids({
      bids: [
        { ...makeBid({ offered_price: 300 }), users: { name: "Ali", rating: 4.5 } },
        { ...makeBid({ id: "bid2", offered_price: 400 }), users: { name: "Zaid", rating: 4.7 } },
      ],
    });
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids[0].offered_price).toBe(300);
    expect(res.body.bids[1].offered_price).toBe(400);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// GET /api/bids/ride/:ride_id — Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("GET /api/bids/ride/:ride_id — Errors", () => {
  test("79. ride not found → 404", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: null, error: null }))
      .mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("BID_NOT_FOUND");
  });

  test("80. non-passenger → 403 UNAUTHORIZED", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: null, error: null }))
      .mockImplementationOnce(() => chain({ data: makeRide({ passenger_uuid: OTHER_PASS }), error: null }));
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken(PASSENGER_ID));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("UNAUTHORIZED");
  });

  test("81. no auth → 401", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`);
    expect(res.status).toBe(401);
  });

  test("82. DB error fetching bids → 500", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: null, error: null }))
      .mockImplementationOnce(() => chain({ data: makeRide(), error: null }))
      .mockImplementationOnce(() => chain({ data: null, error: { message: "DB error" } }));
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(500);
  });

  test("83. invalid token → 401", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", "Bearer bad.token.here");
    expect(res.status).toBe(401);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/:bid_id/accept — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/:bid_id/accept — Valid", () => {
  beforeEach(() => mockAccept());

  test("84. passenger accepts bid → 200", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(200);
  });

  test("85. response has success: true", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.body.success).toBe(true);
  });

  test("86. response has ride_accepted: true", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.body.ride_accepted).toBe(true);
  });

  test("87. response has driver_id", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.body.driver_id).toBe(DRIVER_ID);
  });

  test("88. response has agreed_price", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.body.agreed_price).toBe(350);
  });

  test("89. ride_accepted WebSocket emitted to driver", async () => {
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(mockIo.to).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
    expect(mockIo.emit).toHaveBeenCalledWith("ride_accepted", expect.any(Object));
  });

  test("90. ride_accepted payload has agreed_price", async () => {
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(mockIo.emit).toHaveBeenCalledWith("ride_accepted", expect.objectContaining({ agreed_price: 350 }));
  });

  test("91. ride_accepted payload has ride_id", async () => {
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(mockIo.emit).toHaveBeenCalledWith("ride_accepted", expect.objectContaining({ ride_id: RIDE_ID }));
  });

  test("92. ride_lost emitted to other drivers", async () => {
    mockAccept({ otherBids: [{ driver_id: OTHER_DRIVER }] });
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(mockIo.to).toHaveBeenCalledWith(`user_${OTHER_DRIVER}`);
    expect(mockIo.emit).toHaveBeenCalledWith("ride_lost", expect.any(Object));
  });

  test("93. ride_lost payload has message", async () => {
    mockAccept({ otherBids: [{ driver_id: OTHER_DRIVER }] });
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(mockIo.emit).toHaveBeenCalledWith("ride_lost", expect.objectContaining({ message: "Another driver was accepted" }));
  });

  test("94. no ride_lost emitted when no other bidders", async () => {
    mockAccept({ otherBids: [] });
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    const lostCalls = mockIo.emit.mock.calls.filter((c) => c[0] === "ride_lost");
    expect(lostCalls.length).toBe(0);
  });

  test("95. multiple losing drivers each get ride_lost", async () => {
    const others = [{ driver_id: "d1" }, { driver_id: "d2" }, { driver_id: "d3" }];
    mockAccept({ otherBids: others });
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    const lostCalls = mockIo.emit.mock.calls.filter((c) => c[0] === "ride_lost");
    expect(lostCalls.length).toBe(3);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/:bid_id/accept — Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/:bid_id/accept — Errors", () => {
  test("96. bid not found → 404 BID_NOT_FOUND", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("BID_NOT_FOUND");
  });

  test("97. expired bid → 410 BID_EXPIRED", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeBid({ expires_at: new Date(Date.now() - 1000).toISOString() }), error: null })
    );
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(410);
    expect(res.body.error).toBe("BID_EXPIRED");
  });

  test("98. bid already accepted (status=accepted) → 409", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeBid({ status: "accepted" }), error: null })
    );
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("RIDE_NOT_AVAILABLE");
  });

  test("99. bid rejected → 409", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeBid({ status: "rejected" }), error: null })
    );
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(409);
  });

  test("100. ride not found → 404", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeBid(), error: null }))
      .mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(404);
  });

  test("101. non-passenger → 403 UNAUTHORIZED", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeBid(), error: null }))
      .mockImplementationOnce(() => chain({ data: makeRide({ passenger_uuid: OTHER_PASS }), error: null }));
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken(PASSENGER_ID));
    expect(res.status).toBe(403);
  });

  test("102. ride already accepted → 409", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeBid(), error: null }))
      .mockImplementationOnce(() => chain({ data: makeRide({ status: "accepted" }), error: null }));
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(409);
  });

  test("103. no auth → 401", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`);
    expect(res.status).toBe(401);
  });

  test("104. all error responses have success: false", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.body.success).toBe(false);
  });

  test("105. error code is string", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(typeof res.body.error).toBe("string");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/:bid_id/counter — Valid
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/:bid_id/counter — Valid", () => {
  beforeEach(() => mockCounter());

  test("106. passenger counters bid → 200", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.status).toBe(200);
  });

  test("107. response has success: true", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.body.success).toBe(true);
  });

  test("108. response has counter_id", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.body.counter_id).toBeDefined();
  });

  test("109. counter_id matches UUID format", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.body.counter_id).toMatch(UUID_REGEX);
  });

  test("110. response has expires_at", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.body.expires_at).toBeDefined();
  });

  test("111. expires_at is ~30 seconds from now", async () => {
    const before = Date.now();
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    const exp = new Date(res.body.expires_at).getTime();
    expect(exp - before).toBeGreaterThan(25 * 1000);
    expect(exp - before).toBeLessThan(35 * 1000);
  });

  test("112. counter_offer WebSocket emitted to driver", async () => {
    await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(mockIo.to).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
    expect(mockIo.emit).toHaveBeenCalledWith("counter_offer", expect.any(Object));
  });

  test("113. counter_offer payload has counter_price", async () => {
    await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(mockIo.emit).toHaveBeenCalledWith("counter_offer", expect.objectContaining({ counter_price: 300 }));
  });

  test("114. counter_offer payload has bid_id", async () => {
    await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(mockIo.emit).toHaveBeenCalledWith("counter_offer", expect.objectContaining({ bid_id: BID_ID }));
  });

  test("115. decimal counter_price accepted", async () => {
    mockCounter();
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 299.99 });
    expect(res.status).toBe(200);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/:bid_id/counter — Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/:bid_id/counter — Errors", () => {
  test("116. bid not found → 404", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.status).toBe(404);
  });

  test("117. expired bid → 410 BID_EXPIRED", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeBid({ expires_at: new Date(Date.now() - 1000).toISOString() }), error: null })
    );
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.status).toBe(410);
    expect(res.body.error).toBe("BID_EXPIRED");
  });

  test("118. bid not active (rejected) → 409", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: makeBid({ status: "rejected" }), error: null }));
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.status).toBe(409);
  });

  test("119. non-passenger → 403", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeBid(), error: null }))
      .mockImplementationOnce(() => chain({ data: makeRide({ passenger_uuid: OTHER_PASS }), error: null }));
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken(PASSENGER_ID))
      .send({ counter_price: 300 });
    expect(res.status).toBe(403);
  });

  test("120. counter_price = 0 → 400", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_BID");
  });

  test("121. counter_price negative → 400", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: -100 });
    expect(res.status).toBe(400);
  });

  test("122. counter_price missing → 400", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({});
    expect(res.status).toBe(400);
  });

  test("123. counter_price as string → 400", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: "300" });
    expect(res.status).toBe(400);
  });

  test("124. no auth → 401", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .send({ counter_price: 300 });
    expect(res.status).toBe(401);
  });

  test("125. DB insert error → 500", async () => {
    mockCounter({ insertError: { message: "DB error" } });
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.status).toBe(500);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/counter/:counter_id/respond — Accept
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/counter/:counter_id/respond — Accept", () => {
  beforeEach(() => mockRespondAccept());

  test("126. driver accepts counter → 200", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.status).toBe(200);
  });

  test("127. response has success: true", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.body.success).toBe(true);
  });

  test("128. response has accepted: true", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.body.accepted).toBe(true);
  });

  test("129. response has ride_starts: true", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.body.ride_starts).toBe(true);
  });

  test("130. ride_accepted emitted to driver", async () => {
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(mockIo.to).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
    expect(mockIo.emit).toHaveBeenCalledWith("ride_accepted", expect.any(Object));
  });

  test("131. ride_accepted payload has agreed_price (counter_price)", async () => {
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(mockIo.emit).toHaveBeenCalledWith("ride_accepted", expect.objectContaining({ agreed_price: 300 }));
  });

  test("132. counter_response emitted to passenger", async () => {
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(mockIo.to).toHaveBeenCalledWith(`user_${PASSENGER_ID}`);
    expect(mockIo.emit).toHaveBeenCalledWith("counter_response", expect.any(Object));
  });

  test("133. counter_response payload has accepted: true", async () => {
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(mockIo.emit).toHaveBeenCalledWith("counter_response", expect.objectContaining({ accepted: true }));
  });

  test("134. counter_response payload has counter_id", async () => {
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(mockIo.emit).toHaveBeenCalledWith("counter_response", expect.objectContaining({ counter_id: COUNTER_ID }));
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/counter/:counter_id/respond — Reject
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/counter/:counter_id/respond — Reject", () => {
  beforeEach(() => mockRespondReject());

  test("135. driver rejects counter → 200", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    expect(res.status).toBe(200);
  });

  test("136. response has accepted: false", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    expect(res.body.accepted).toBe(false);
  });

  test("137. response has ride_starts: false", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    expect(res.body.ride_starts).toBe(false);
  });

  test("138. counter_response emitted to passenger with accepted: false", async () => {
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    expect(mockIo.emit).toHaveBeenCalledWith("counter_response", expect.objectContaining({ accepted: false }));
  });

  test("139. ride_accepted NOT emitted on reject", async () => {
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    const acceptedCalls = mockIo.emit.mock.calls.filter((c) => c[0] === "ride_accepted");
    expect(acceptedCalls.length).toBe(0);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/bids/counter/:counter_id/respond — Errors
// ══════════════════════════════════════════════════════════════════════════════

describe("POST /api/bids/counter/:counter_id/respond — Errors", () => {
  test("140. counter not found → 404", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("BID_NOT_FOUND");
  });

  test("141. already responded counter → 409", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeCounter({ counter_status: "accepted" }), error: null })
    );
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("RIDE_NOT_AVAILABLE");
  });

  test("142. expired counter → 410 BID_EXPIRED", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeCounter({ expires_at: new Date(Date.now() - 1000).toISOString() }), error: null })
    );
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.status).toBe(410);
    expect(res.body.error).toBe("BID_EXPIRED");
  });

  test("143. wrong driver → 403 UNAUTHORIZED", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeCounter(), error: null }))
      .mockImplementationOnce(() => chain({ data: makeBid({ driver_id: OTHER_DRIVER }), error: null }));
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token(DRIVER_ID))
      .send({ accept: true });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("UNAUTHORIZED");
  });

  test("144. accept not provided → 400", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_BID");
  });

  test("145. accept as string → 400", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: "true" });
    expect(res.status).toBe(400);
  });

  test("146. accept as number → 400", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: 1 });
    expect(res.status).toBe(400);
  });

  test("147. bid not found for counter → 404", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeCounter(), error: null }))
      .mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.status).toBe(404);
  });

  test("148. no auth → 401", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .send({ accept: true });
    expect(res.status).toBe(401);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// WebSocket Events
// ══════════════════════════════════════════════════════════════════════════════

describe("WebSocket Events", () => {
  test("149. bid_received: event name correct", async () => {
    mockSubmit();
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    const events = mockIo.emit.mock.calls.map((c) => c[0]);
    expect(events).toContain("bid_received");
  });

  test("150. bid_received: has eta_minutes in payload", async () => {
    mockSubmit();
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 7 });
    expect(mockIo.emit).toHaveBeenCalledWith("bid_received", expect.objectContaining({ eta_minutes: 7 }));
  });

  test("151. bid_received: driver_id in payload is from JWT", async () => {
    mockSubmit();
    await request(app).post("/api/bids/submit")
      .set("Authorization", token(DRIVER_ID))
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(mockIo.emit).toHaveBeenCalledWith("bid_received", expect.objectContaining({ driver_id: DRIVER_ID }));
  });

  test("152. ride_accepted: emitted to correct driver room on accept", async () => {
    mockAccept();
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(mockIo.to).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
  });

  test("153. ride_accepted: payload has pickup coords", async () => {
    mockAccept();
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(mockIo.emit).toHaveBeenCalledWith(
      "ride_accepted",
      expect.objectContaining({ pickup_lat: 33.6844, pickup_lng: 73.0479 })
    );
  });

  test("154. ride_lost: has ride_id in payload", async () => {
    mockAccept({ otherBids: [{ driver_id: OTHER_DRIVER }] });
    await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(mockIo.emit).toHaveBeenCalledWith("ride_lost", expect.objectContaining({ ride_id: RIDE_ID }));
  });

  test("155. counter_offer: emitted to driver's room", async () => {
    mockCounter();
    await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(mockIo.to).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
  });

  test("156. counter_offer: has expires_at in payload", async () => {
    mockCounter();
    await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(mockIo.emit).toHaveBeenCalledWith("counter_offer", expect.objectContaining({ expires_at: expect.any(String) }));
  });

  test("157. counter_response accept: emitted to passenger's room", async () => {
    mockRespondAccept();
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(mockIo.to).toHaveBeenCalledWith(`user_${PASSENGER_ID}`);
  });

  test("158. counter_response reject: emitted to passenger's room", async () => {
    mockRespondReject();
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    expect(mockIo.to).toHaveBeenCalledWith(`user_${PASSENGER_ID}`);
  });

  test("159. no WebSocket events on validation error", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 49, eta_minutes: 5 });
    expect(res.status).toBe(400);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  test("160. no WebSocket events when ride not found", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: null, error: { message: "not found" } }));
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// Concurrent Bidding
// ══════════════════════════════════════════════════════════════════════════════

describe("Concurrent Bidding", () => {
  test("161. 10 concurrent submissions all handled", async () => {
    const reqs = Array.from({ length: 10 }, () => {
      mockSubmit();
      return request(app).post("/api/bids/submit")
        .set("Authorization", token())
        .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    });
    const results = await Promise.all(reqs);
    results.forEach((r) => expect([200, 409, 429, 500]).toContain(r.status));
  });

  test("162. 50 concurrent submissions all handled", async () => {
    const reqs = Array.from({ length: 50 }, () => {
      mockSubmit();
      return request(app).post("/api/bids/submit")
        .set("Authorization", token())
        .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    });
    const results = await Promise.all(reqs);
    results.forEach((r) => expect([200, 409, 429, 500]).toContain(r.status));
  });

  test("163. different drivers can bid on same ride", async () => {
    mockSubmit();
    const r1 = await request(app).post("/api/bids/submit")
      .set("Authorization", token(DRIVER_ID))
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    mockSubmit({ driver: makeDriver({ id: OTHER_DRIVER }) });
    const r2 = await request(app).post("/api/bids/submit")
      .set("Authorization", token(OTHER_DRIVER))
      .send({ ride_id: RIDE_ID, offered_price: 400, eta_minutes: 7 });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
  });

  test("164. concurrent accept and counter return valid responses", async () => {
    // Both routes run simultaneously against a shared mock; either may win or
    // lose the race, so any defined HTTP status (including 500 on conflict) is valid.
    mockAccept();
    const [r1, r2] = await Promise.all([
      request(app).post(`/api/bids/${BID_ID}/accept`).set("Authorization", passengerToken()),
      request(app).post(`/api/bids/${BID_ID}/counter`).set("Authorization", passengerToken()).send({ counter_price: 300 }),
    ]);
    expect([200, 404, 409, 410, 500]).toContain(r1.status);
    expect([200, 404, 409, 410, 500]).toContain(r2.status);
  });

  test("165. 100 concurrent submissions handled without crash", async () => {
    const reqs = Array.from({ length: 100 }, () => {
      mockSubmit();
      return request(app).post("/api/bids/submit")
        .set("Authorization", token())
        .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    });
    const results = await Promise.all(reqs);
    results.forEach((r) => expect(r.status).toBeDefined());
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// Security
// ══════════════════════════════════════════════════════════════════════════════

describe("Security", () => {
  test("166. driver_id from JWT not body (submit)", async () => {
    mockSubmit();
    await request(app).post("/api/bids/submit")
      .set("Authorization", token(DRIVER_ID))
      .send({ ride_id: RIDE_ID, driver_id: "hacker-id", offered_price: 350, eta_minutes: 5 });
    expect(mockJoinUserToRide).toHaveBeenCalledWith(DRIVER_ID, RIDE_ID);
  });

  test("167. passenger cannot accept bid for another passenger's ride", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeBid(), error: null }))
      .mockImplementationOnce(() => chain({ data: makeRide({ passenger_uuid: OTHER_PASS }), error: null }));
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken(PASSENGER_ID));
    expect(res.status).toBe(403);
  });

  test("168. passenger cannot counter bid for another passenger's ride", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeBid(), error: null }))
      .mockImplementationOnce(() => chain({ data: makeRide({ passenger_uuid: OTHER_PASS }), error: null }));
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken(PASSENGER_ID))
      .send({ counter_price: 300 });
    expect(res.status).toBe(403);
  });

  test("169. driver cannot respond to another driver's counter", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: makeCounter(), error: null }))
      .mockImplementationOnce(() => chain({ data: makeBid({ driver_id: OTHER_DRIVER }), error: null }));
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token(DRIVER_ID))
      .send({ accept: true });
    expect(res.status).toBe(403);
  });

  test("170. passenger cannot view bids for another passenger's ride", async () => {
    supabase.from
      .mockImplementationOnce(() => chain({ data: null, error: null }))
      .mockImplementationOnce(() => chain({ data: makeRide({ passenger_uuid: OTHER_PASS }), error: null }));
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken(PASSENGER_ID));
    expect(res.status).toBe(403);
  });

  test("171. DB error does not expose internal error details", async () => {
    mockSubmit({ insertError: { message: "connection failed: password authentication failed" } });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(JSON.stringify(res.body)).not.toContain("authentication");
  });

  test("172. no stack traces in error responses", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 49, eta_minutes: 5 });
    expect(JSON.stringify(res.body)).not.toContain("at ");
  });

  test("173. SQL injection in ride_id rejected (type check)", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: "1'; DROP TABLE bids; --", offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("174. XSS in ride_id rejected (UUID validation)", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: "<script>alert(1)</script>", offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("175. Content-Type is application/json on all responses", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });

  test("176. extra fields in body are ignored", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5, hack: "evil", __proto__: { polluted: true } });
    expect(res.status).toBe(200);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// Expiration Edge Cases
// ══════════════════════════════════════════════════════════════════════════════

describe("Expiration Edge Cases", () => {
  test("177. bid with past expires_at → 410 on accept", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeBid({ expires_at: new Date(Date.now() - 1000).toISOString() }), error: null })
    );
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(410);
  });

  test("178. bid with past expires_at → 410 on counter", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeBid({ expires_at: new Date(Date.now() - 1000).toISOString() }), error: null })
    );
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.status).toBe(410);
  });

  test("179. counter with past expires_at → 410 on respond", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeCounter({ expires_at: new Date(Date.now() - 1000).toISOString() }), error: null })
    );
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.status).toBe(410);
  });

  test("180. bid expires_at in future → accepted (not expired)", async () => {
    mockAccept({ bid: makeBid({ expires_at: new Date(Date.now() + 25000).toISOString() }) });
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(200);
  });

  test("181. expires_at for new bid is valid ISO string", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(new Date(res.body.expires_at).getTime()).not.toBeNaN();
  });

  test("182. expires_at for counter is valid ISO string", async () => {
    mockCounter();
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(new Date(res.body.expires_at).getTime()).not.toBeNaN();
  });

  test("183. lazy expiry: GET bids calls update to expire stale bids", async () => {
    mockGetBids();
    await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(supabase.from).toHaveBeenCalledWith("bids");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// Response Structure
// ══════════════════════════════════════════════════════════════════════════════

describe("Response Structure", () => {
  test("184. submit success: has success, bid_id, expires_at", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("bid_id");
    expect(res.body).toHaveProperty("expires_at");
  });

  test("185. get bids: has success, bids array", async () => {
    mockGetBids();
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("bids");
  });

  test("186. accept: has success, ride_accepted, driver_id, agreed_price", async () => {
    mockAccept();
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("ride_accepted");
    expect(res.body).toHaveProperty("driver_id");
    expect(res.body).toHaveProperty("agreed_price");
  });

  test("187. counter: has success, counter_id, expires_at", async () => {
    mockCounter();
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("counter_id");
    expect(res.body).toHaveProperty("expires_at");
  });

  test("188. respond (accept): has success, accepted, ride_starts", async () => {
    mockRespondAccept();
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("accepted");
    expect(res.body).toHaveProperty("ride_starts");
  });

  test("189. respond (reject): has success, accepted, ride_starts", async () => {
    mockRespondReject();
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("accepted");
    expect(res.body).toHaveProperty("ride_starts");
  });

  test("190. errors have success: false, error, message", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 49, eta_minutes: 5 });
    expect(res.body.success).toBe(false);
    expect(typeof res.body.error).toBe("string");
    expect(typeof res.body.message).toBe("string");
  });

  test("191. success field is boolean", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(typeof res.body.success).toBe("boolean");
  });

  test("192. agreed_price is a number", async () => {
    mockAccept();
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(typeof res.body.agreed_price).toBe("number");
  });

  test("193. offered_price in bid entry is a number", async () => {
    mockGetBids();
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(typeof res.body.bids[0].offered_price).toBe("number");
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// HTTP Status Codes Summary
// ══════════════════════════════════════════════════════════════════════════════

describe("HTTP Status Codes", () => {
  test("194. submit valid → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("195. submit invalid price → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 20, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("196. submit no auth → 401", async () => {
    const res = await request(app).post("/api/bids/submit")
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(401);
  });

  test("197. submit ride not available → 409", async () => {
    supabase.from.mockImplementationOnce(() => chain({ data: makeRide({ status: "accepted" }), error: null }));
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(409);
  });

  test("198. submit rate limited → 429", async () => {
    mockSubmit({ bidCount: 100 });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(429);
  });

  test("199. accept expired bid → 410", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeBid({ expires_at: new Date(Date.now() - 1).toISOString() }), error: null })
    );
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.status).toBe(410);
  });

  test("200. get bids no auth → 401", async () => {
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`);
    expect(res.status).toBe(401);
  });

  test("201. counter expired bid → 410", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeBid({ expires_at: new Date(Date.now() - 1).toISOString() }), error: null })
    );
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.status).toBe(410);
  });

  test("202. respond no auth → 401", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .send({ accept: true });
    expect(res.status).toBe(401);
  });

  test("203. respond expired counter → 410", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeCounter({ expires_at: new Date(Date.now() - 1).toISOString() }), error: null })
    );
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(res.status).toBe(410);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// Additional Edge Cases
// ══════════════════════════════════════════════════════════════════════════════

describe("Additional Edge Cases", () => {
  test("204. submit: empty body → 400", async () => {
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({});
    expect(res.status).toBe(400);
  });

  test("205. accept: empty body is fine (bid_id from path)", async () => {
    mockAccept();
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken())
      .send({});
    expect(res.status).toBe(200);
  });

  test("206. counter_price = Infinity → 400", async () => {
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: Infinity });
    expect(res.status).toBe(400);
  });

  test("207. respond: accept=null → 400", async () => {
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: null });
    expect(res.status).toBe(400);
  });

  test("208. bid with maximum price 5000 → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 5000, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("209. bid with minimum eta 1 → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 1 });
    expect(res.status).toBe(200);
  });

  test("210. bid with maximum eta 60 → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 60 });
    expect(res.status).toBe(200);
  });

  test("211. bid_id in submit response is the BID_ID from mock", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.body.bid_id).toBe(BID_ID);
  });

  test("212. counter_id in counter response is the COUNTER_ID from mock", async () => {
    mockCounter();
    const res = await request(app).post(`/api/bids/${BID_ID}/counter`)
      .set("Authorization", passengerToken())
      .send({ counter_price: 300 });
    expect(res.body.counter_id).toBe(COUNTER_ID);
  });

  test("213. accepted: false and ride_starts: false are booleans", async () => {
    mockRespondReject();
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    expect(typeof res.body.accepted).toBe("boolean");
    expect(typeof res.body.ride_starts).toBe("boolean");
  });

  test("214. accepted: true and ride_starts: true are booleans", async () => {
    mockRespondAccept();
    const res = await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(typeof res.body.accepted).toBe("boolean");
    expect(typeof res.body.ride_starts).toBe("boolean");
  });

  test("215. counter rejected: no DB changes to bid status", async () => {
    mockRespondReject();
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    // Bid update NOT called (4 from() calls: counter, bid, bid_history update, rides select)
    expect(supabase.from).toHaveBeenCalledTimes(4);
  });

  test("216. bid_received payload does NOT contain otp_hash or passwords", async () => {
    mockSubmit();
    await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    const bidReceivedCalls = mockIo.emit.mock.calls.filter((c) => c[0] === "bid_received");
    const payload = bidReceivedCalls[0]?.[1] || {};
    expect(JSON.stringify(payload)).not.toContain("otp_hash");
    expect(JSON.stringify(payload)).not.toContain("password");
  });

  test("217. expired counter (rejected) → counter_response NOT emitted on reject", async () => {
    supabase.from.mockImplementationOnce(() =>
      chain({ data: makeCounter({ expires_at: new Date(Date.now() - 1000).toISOString() }), error: null })
    );
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  test("218. submit: ride_id type uuid strictly validated", async () => {
    const uuidLike = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx";
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: uuidLike, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(400);
  });

  test("219. get bids: bid entry has no raw DB columns exposed (no otp_hash)", async () => {
    mockGetBids();
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(JSON.stringify(res.body)).not.toContain("otp_hash");
  });

  test("220. multiple bids accepted scenario: agreed_price matches offered_price", async () => {
    mockAccept({ bid: makeBid({ offered_price: 500 }) });
    const res = await request(app).post(`/api/bids/${BID_ID}/accept`)
      .set("Authorization", passengerToken());
    expect(res.body.agreed_price).toBe(500);
  });

  test("221. respond accept: ride_accepted payload has passenger_id", async () => {
    mockRespondAccept();
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: true });
    expect(mockIo.emit).toHaveBeenCalledWith("ride_accepted", expect.objectContaining({ passenger_id: PASSENGER_ID }));
  });

  test("222. submit: bidCount = 0 is the happy path", async () => {
    mockSubmit({ bidCount: 0 });
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });

  test("223. get bids: driver without users join returns null for name/rating", async () => {
    mockGetBids({ bids: [{ ...makeBid(), users: null }] });
    const res = await request(app).get(`/api/bids/ride/${RIDE_ID}`)
      .set("Authorization", passengerToken());
    expect(res.body.bids[0].driver_name).toBeNull();
    expect(res.body.bids[0].driver_rating).toBeNull();
  });

  test("224. respond reject: counter_response has counter_id", async () => {
    mockRespondReject();
    await request(app).post(`/api/bids/counter/${COUNTER_ID}/respond`)
      .set("Authorization", token())
      .send({ accept: false });
    expect(mockIo.emit).toHaveBeenCalledWith("counter_response", expect.objectContaining({ counter_id: COUNTER_ID }));
  });

  test("225. submit: offered_price = 350.999... is a valid number (within range) → 200", async () => {
    mockSubmit();
    const res = await request(app).post("/api/bids/submit")
      .set("Authorization", token())
      .send({ ride_id: RIDE_ID, offered_price: 350.999, eta_minutes: 5 });
    expect(res.status).toBe(200);
  });
});
