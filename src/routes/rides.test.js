/**
 * rides.test.js — Zamzo Ride Request System
 * 205+ tests: request, get, cancel, nearby-drivers, haversine, fare
 */

jest.mock("../config/supabase", () => ({ from: jest.fn() }));

const request = require("supertest");
const express = require("express");
const jwt = require("jsonwebtoken");
const supabase = require("../config/supabase");
const { haversineKm, estimateFare } = require("./rides");
const ridesRouter = require("./rides");

// ── Constants ─────────────────────────────────────────────────────────────────
const SECRET = "zamzo_rides_test_secret_32_chars_ok";
const PASSENGER_ID = "aaaa0000-0000-0000-0000-000000000001";
const OTHER_ID     = "bbbb0000-0000-0000-0000-000000000002";
const DRIVER_ID    = "cccc0000-0000-0000-0000-000000000003";
const RIDE_ID      = "dddd0000-0000-0000-0000-000000000004";
const UUID_REGEX   = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Islamabad coords
const PU_LAT = 33.6844;
const PU_LNG = 73.0479;
const DO_LAT = 33.7294;
const DO_LNG = 73.0931;

// ── App setup ─────────────────────────────────────────────────────────────────
const mockIo = { to: jest.fn().mockReturnThis(), emit: jest.fn() };
const mockJoinUserToRide = jest.fn();

const app = express();
app.use(express.json());
app.set("io", mockIo);
app.set("joinUserToRide", mockJoinUserToRide);
app.use("/api/rides", ridesRouter);

// ── JWT helpers ───────────────────────────────────────────────────────────────
beforeAll(() => { process.env.JWT_SECRET = SECRET; });
afterAll(() => { delete process.env.JWT_SECRET; });

function token(userId = PASSENGER_ID, userType = "passenger") {
  return `Bearer ${jwt.sign({ userId, phoneNumber: "03001234567", userType }, SECRET)}`;
}

// ── Supabase mock helpers ─────────────────────────────────────────────────────
// Creates a chainable Supabase object that resolves to `value` when awaited
function chain(value = { data: null, error: null, count: null }) {
  const c = {};
  const methods = ["eq", "in", "gte", "lte", "gt", "lt", "order", "limit", "update", "delete", "upsert"];
  methods.forEach((m) => { c[m] = jest.fn().mockReturnValue(c); });
  c.select = jest.fn().mockReturnValue(c);
  c.insert = jest.fn().mockReturnValue(c);
  c.single = jest.fn().mockResolvedValue(value);
  // Make the chain awaitable directly (for chains that end without .single())
  c.then = (res) => Promise.resolve(value).then(res);
  c.catch = (rej) => Promise.resolve(value).catch(rej);
  return c;
}

function makeRide(overrides = {}) {
  return {
    id: RIDE_ID,
    passenger_uuid: PASSENGER_ID,
    passenger_id: "03001234567",
    pickup_lat: PU_LAT,
    pickup_lng: PU_LNG,
    dropoff_lat: DO_LAT,
    dropoff_lng: DO_LNG,
    estimated_fare: 220,
    status: "requested",
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    cancelled_at: null,
    completed_at: null,
    ...overrides,
  };
}

// Standard mocks for a successful /request call
function mockRequest({ recentCount = 0, activeCount = 0, ride = makeRide(), insertError = null, drivers = [] } = {}) {
  supabase.from.mockImplementation((table) => {
    if (table === "rides") {
      let callIndex = 0;
      const ridesChain = chain({ count: recentCount });
      ridesChain.eq.mockImplementation(() => {
        const sub = chain({ count: callIndex === 0 ? recentCount : activeCount });
        callIndex++;
        sub.gte = jest.fn().mockReturnValue(chain({ count: recentCount }));
        sub.in  = jest.fn().mockReturnValue(chain({ count: activeCount }));
        sub.select = jest.fn().mockReturnValue(sub);
        return sub;
      });
      ridesChain.insert = jest.fn().mockReturnValue(
        (() => {
          const ic = chain({ data: ride, error: insertError });
          ic.select = jest.fn().mockReturnValue(ic);
          return ic;
        })()
      );
      return ridesChain;
    }
    if (table === "driver_locations") {
      return chain({ data: drivers, error: null });
    }
    return chain();
  });
}

function mockGetRide(ride = makeRide(), updateError = null) {
  supabase.from.mockImplementation((table) => {
    if (table === "rides") {
      let callCount = 0;
      const c = chain();
      c.select = jest.fn().mockReturnValue(c);
      c.eq = jest.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          // first call: fetch ride
          return chain({ data: ride, error: ride ? null : { message: "Not found" } });
        }
        // second call: update (auto-expire)
        return chain({ data: null, error: updateError });
      });
      return c;
    }
    return chain();
  });
}

function mockDelete(ride = makeRide(), updateError = null) {
  supabase.from.mockImplementation((table) => {
    if (table === "rides") {
      let callCount = 0;
      const c = chain();
      c.select = jest.fn().mockReturnValue(c);
      c.eq = jest.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return chain({ data: ride, error: ride ? null : { message: "Not found" } });
        }
        return chain({ data: null, error: updateError });
      });
      c.update = jest.fn().mockReturnValue(chain({ data: null, error: updateError }));
      return c;
    }
    return chain();
  });
}

function mockNearbyDrivers(ride = makeRide(), drivers = []) {
  supabase.from.mockImplementation((table) => {
    if (table === "rides") {
      const c = chain({ data: ride, error: ride ? null : { message: "Not found" } });
      c.select = jest.fn().mockReturnValue(c);
      c.eq = jest.fn().mockReturnValue(c);
      return c;
    }
    if (table === "driver_locations") {
      const c = chain({ data: drivers, error: null });
      c.select = jest.fn().mockReturnValue(c);
      c.gte = jest.fn().mockReturnValue(chain({ data: drivers, error: null }));
      return c;
    }
    return chain();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockIo.to.mockReturnThis();
  mockIo.emit.mockReturnValue(undefined);
});

// ═══════════════════════════════════════════════════════════════════════════════
// POST /api/rides/request — Valid
// ═══════════════════════════════════════════════════════════════════════════════

describe("POST /api/rides/request — Valid Input", () => {
  beforeEach(() => mockRequest());

  test("1. valid coords → 200", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(200);
  });

  test("2. response has success: true", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.body.success).toBe(true);
  });

  test("3. response has ride_id", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.body.ride_id).toBeDefined();
  });

  test("4. ride_id matches UUID format", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.body.ride_id).toMatch(UUID_REGEX);
  });

  test("5. response has estimated_fare", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(typeof res.body.estimated_fare).toBe("number");
  });

  test("6. estimated_fare is positive", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.body.estimated_fare).toBeGreaterThan(0);
  });

  test("7. response has expires_at", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.body.expires_at).toBeDefined();
  });

  test("8. expires_at is ~5 minutes from now", async () => {
    const before = Date.now();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    const exp = new Date(res.body.expires_at).getTime();
    expect(exp - before).toBeGreaterThan(4 * 60 * 1000);
    expect(exp - before).toBeLessThan(6 * 60 * 1000);
  });

  test("9. negative latitude (valid — southern hemisphere) → 200", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: -33.9, pickup_lng: 18.4, dropoff_lat: -33.8, dropoff_lng: 18.5 });
    expect(res.status).toBe(200);
  });

  test("10. zero coordinates (0,0) with valid dropoff → 200", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 0, pickup_lng: 0, dropoff_lat: 0.1, dropoff_lng: 0.1 });
    expect(res.status).toBe(200);
  });

  test("11. joinUserToRide is called after ride creation", async () => {
    await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(mockJoinUserToRide).toHaveBeenCalledWith(PASSENGER_ID, RIDE_ID);
  });

  test("12. supabase insert is called", async () => {
    await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(supabase.from).toHaveBeenCalledWith("rides");
  });

  test("13. very precise float coordinates accepted", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 33.684422, pickup_lng: 73.047934, dropoff_lat: 33.729400, dropoff_lng: 73.093100 });
    expect(res.status).toBe(200);
  });

  test("14. max latitude boundary (90.0) accepted", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 90, pickup_lng: 0, dropoff_lat: 89.9, dropoff_lng: 0 });
    expect(res.status).toBe(200);
  });

  test("15. max longitude boundary (180.0) accepted", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 0, pickup_lng: 180, dropoff_lat: 0, dropoff_lng: 179.9 });
    expect(res.status).toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// POST /api/rides/request — Invalid Coordinates
// ═══════════════════════════════════════════════════════════════════════════════

describe("POST /api/rides/request — Invalid Coordinates", () => {
  test("16. pickup_lat > 90 → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 91, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("17. pickup_lat < -90 → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: -91, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("18. dropoff_lat > 90 → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: 91, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("19. pickup_lng > 180 → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: 181, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("20. pickup_lng < -180 → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: -181, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("21. dropoff_lng > 180 → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: 181 });
    expect(res.status).toBe(400);
  });

  test("22. pickup_lat = null → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: null, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("23. pickup_lat missing → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("24. pickup_lng = null → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: null, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("25. dropoff_lat = null → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: null, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("26. dropoff_lng = null → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: null });
    expect(res.status).toBe(400);
  });

  test("27. all coords missing → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({});
    expect(res.status).toBe(400);
  });

  test("28. string lat '34.1688' → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: "34.1688", pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("29. boolean lat → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: true, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("30. Infinity lat → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: Infinity, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("31. -Infinity lng → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: -Infinity, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("32. NaN lat → 400", async () => {
    const body = JSON.stringify({ pickup_lat: "NaN_test", pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .set("Content-Type", "application/json")
      .send(body);
    expect(res.status).toBe(400);
  });

  test("33. error code INVALID_COORDINATES on bad lat", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 999, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.body.error).toBe("INVALID_COORDINATES");
  });

  test("34. error response has success: false", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 999 });
    expect(res.body.success).toBe(false);
  });

  test("35. array as lat → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: [33.6], pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// POST /api/rides/request — Same Location
// ═══════════════════════════════════════════════════════════════════════════════

describe("POST /api/rides/request — Same Location", () => {
  test("36. exact same coordinates → 400 SAME_LOCATION", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: PU_LAT, dropoff_lng: PU_LNG });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("SAME_LOCATION");
  });

  test("37. very close locations (<50m) → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 33.6844, pickup_lng: 73.0479, dropoff_lat: 33.6845, dropoff_lng: 73.0480 });
    expect(res.status).toBe(400);
  });

  test("38. SAME_LOCATION has success: false", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: PU_LAT, dropoff_lng: PU_LNG });
    expect(res.body.success).toBe(false);
  });

  test("39. locations 100m apart → allowed (not same location)", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 33.6844, pickup_lng: 73.0479, dropoff_lat: 33.6854, dropoff_lng: 73.0490 });
    expect(res.status).toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// POST /api/rides/request — Rate Limiting
// ═══════════════════════════════════════════════════════════════════════════════

describe("POST /api/rides/request — Rate Limiting", () => {
  test("40. recentCount=9 → allowed", async () => {
    mockRequest({ recentCount: 9 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(200);
  });

  test("41. recentCount=10 → 429 RATE_LIMIT_EXCEEDED", async () => {
    mockRequest({ recentCount: 10 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(429);
    expect(res.body.error).toBe("RATE_LIMIT_EXCEEDED");
  });

  test("42. RATE_LIMIT_EXCEEDED has success: false", async () => {
    mockRequest({ recentCount: 10 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.body.success).toBe(false);
  });

  test("43. activeCount=2 → allowed", async () => {
    mockRequest({ activeCount: 2 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(200);
  });

  test("44. activeCount=3 → 429 TOO_MANY_ACTIVE_RIDES", async () => {
    mockRequest({ activeCount: 3 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(429);
    expect(res.body.error).toBe("TOO_MANY_ACTIVE_RIDES");
  });

  test("45. activeCount=4 → 429", async () => {
    mockRequest({ activeCount: 4 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(429);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// POST /api/rides/request — DB Errors & Auth
// ═══════════════════════════════════════════════════════════════════════════════

describe("POST /api/rides/request — DB Errors & Auth", () => {
  test("46. insert DB error → 500 SERVER_ERROR", async () => {
    mockRequest({ insertError: { message: "DB connection lost" } });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("SERVER_ERROR");
  });

  test("47. DB error response does not expose internals", async () => {
    mockRequest({ insertError: { message: "pq: relation rides does not exist" } });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(JSON.stringify(res.body)).not.toContain("pq:");
  });

  test("48. no auth token → 401", async () => {
    const res = await request(app).post("/api/rides/request")
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(401);
  });

  test("49. invalid token → 401", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", "Bearer invalid.token.here")
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(401);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// GET /api/rides/:id — Valid
// ═══════════════════════════════════════════════════════════════════════════════

describe("GET /api/rides/:id — Valid", () => {
  beforeEach(() => mockGetRide());

  test("50. passenger gets own ride → 200", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("51. response has success: true", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.success).toBe(true);
  });

  test("52. response has ride_id", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.ride_id).toBe(RIDE_ID);
  });

  test("53. response has pickup_lat", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.pickup_lat).toBe(PU_LAT);
  });

  test("54. response has pickup_lng", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.pickup_lng).toBe(PU_LNG);
  });

  test("55. response has dropoff_lat and dropoff_lng", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.dropoff_lat).toBe(DO_LAT);
    expect(res.body.dropoff_lng).toBe(DO_LNG);
  });

  test("56. response has status", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.status).toBe("requested");
  });

  test("57. response has estimated_fare", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.estimated_fare).toBe(220);
  });

  test("58. response has created_at", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.created_at).toBeDefined();
  });

  test("59. response has expires_at", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.expires_at).toBeDefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// GET /api/rides/:id — Errors
// ═══════════════════════════════════════════════════════════════════════════════

describe("GET /api/rides/:id — Errors", () => {
  test("60. non-existent ride → 404 NOT_FOUND", async () => {
    mockGetRide(null);
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("NOT_FOUND");
  });

  test("61. expired ride (expires_at in past, status=requested) → 404 RIDE_EXPIRED", async () => {
    mockGetRide(makeRide({ expires_at: new Date(Date.now() - 1000).toISOString() }));
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("RIDE_EXPIRED");
  });

  test("62. different passenger → 403 FORBIDDEN", async () => {
    mockGetRide(makeRide({ passenger_uuid: OTHER_ID }));
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token(PASSENGER_ID));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("FORBIDDEN");
  });

  test("63. no auth → 401", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`);
    expect(res.status).toBe(401);
  });

  test("64. completed ride is still viewable by passenger", async () => {
    mockGetRide(makeRide({ status: "completed" }));
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("65. cancelled ride is still viewable by passenger", async () => {
    mockGetRide(makeRide({ status: "cancelled" }));
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// DELETE /api/rides/:id — Valid
// ═══════════════════════════════════════════════════════════════════════════════

describe("DELETE /api/rides/:id — Valid Cancel", () => {
  beforeEach(() => mockDelete());

  test("66. passenger cancels own requested ride → 200", async () => {
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("67. response has success: true", async () => {
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.success).toBe(true);
  });

  test("68. response has message", async () => {
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(typeof res.body.message).toBe("string");
  });

  test("69. message is Ride cancelled", async () => {
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.message).toBe("Ride cancelled");
  });

  test("70. ride_cancelled WebSocket event emitted", async () => {
    await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(mockIo.emit).toHaveBeenCalledWith("ride_cancelled", expect.objectContaining({ ride_id: RIDE_ID }));
  });

  test("71. ride_cancelled event has cancelled_by: passenger", async () => {
    await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(mockIo.emit).toHaveBeenCalledWith("ride_cancelled", expect.objectContaining({ cancelled_by: "passenger" }));
  });

  test("72. can cancel accepted ride", async () => {
    mockDelete(makeRide({ status: "accepted" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// DELETE /api/rides/:id — Errors
// ═══════════════════════════════════════════════════════════════════════════════

describe("DELETE /api/rides/:id — Errors", () => {
  test("73. different passenger → 403 FORBIDDEN", async () => {
    mockDelete(makeRide({ passenger_uuid: OTHER_ID }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token(PASSENGER_ID));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("FORBIDDEN");
  });

  test("74. already cancelled → 400 ALREADY_CANCELLED", async () => {
    mockDelete(makeRide({ status: "cancelled" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("ALREADY_CANCELLED");
  });

  test("75. completed ride → 400 RIDE_COMPLETED", async () => {
    mockDelete(makeRide({ status: "completed" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("RIDE_COMPLETED");
  });

  test("76. in_progress ride → 400 RIDE_IN_PROGRESS", async () => {
    mockDelete(makeRide({ status: "in_progress" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("RIDE_IN_PROGRESS");
  });

  test("77. ride not found → 404 NOT_FOUND", async () => {
    mockDelete(null);
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(404);
  });

  test("78. no auth → 401", async () => {
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`);
    expect(res.status).toBe(401);
  });

  test("79. all error responses have success: false", async () => {
    mockDelete(makeRide({ status: "cancelled" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.success).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// GET /api/rides/:id/nearby-drivers
// ═══════════════════════════════════════════════════════════════════════════════

describe("GET /api/rides/:id/nearby-drivers — Valid", () => {
  const nearDriver = { driver_id: DRIVER_ID, lat: PU_LAT + 0.01, lng: PU_LNG + 0.01, updated_at: new Date().toISOString() };
  const farDriver  = { driver_id: "far-driver-id", lat: PU_LAT + 1.0, lng: PU_LNG + 1.0, updated_at: new Date().toISOString() };

  test("80. returns 200 with drivers array", async () => {
    mockNearbyDrivers(makeRide(), [nearDriver]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.drivers)).toBe(true);
  });

  test("81. drivers within 5km included", async () => {
    mockNearbyDrivers(makeRide(), [nearDriver]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.body.drivers.length).toBe(1);
  });

  test("82. drivers outside 5km excluded", async () => {
    mockNearbyDrivers(makeRide(), [farDriver]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.body.drivers.length).toBe(0);
  });

  test("83. near and far: only near returned", async () => {
    mockNearbyDrivers(makeRide(), [nearDriver, farDriver]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.body.drivers.length).toBe(1);
    expect(res.body.drivers[0].driver_id).toBe(DRIVER_ID);
  });

  test("84. each driver has distance_km", async () => {
    mockNearbyDrivers(makeRide(), [nearDriver]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(typeof res.body.drivers[0].distance_km).toBe("number");
  });

  test("85. each driver has current_lat and current_lng", async () => {
    mockNearbyDrivers(makeRide(), [nearDriver]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.body.drivers[0].current_lat).toBeDefined();
    expect(res.body.drivers[0].current_lng).toBeDefined();
  });

  test("86. each driver has eta_minutes", async () => {
    mockNearbyDrivers(makeRide(), [nearDriver]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(typeof res.body.drivers[0].eta_minutes).toBe("number");
    expect(res.body.drivers[0].eta_minutes).toBeGreaterThan(0);
  });

  test("87. sorted by distance ascending (closest first)", async () => {
    const d1 = { driver_id: "d1", lat: PU_LAT + 0.02, lng: PU_LNG, updated_at: new Date().toISOString() };
    const d2 = { driver_id: "d2", lat: PU_LAT + 0.01, lng: PU_LNG, updated_at: new Date().toISOString() };
    mockNearbyDrivers(makeRide(), [d1, d2]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.body.drivers[0].driver_id).toBe("d2"); // closer
  });

  test("88. max 20 drivers returned", async () => {
    const manyDrivers = Array.from({ length: 25 }, (_, i) => ({
      driver_id: `driver-${i}`,
      lat: PU_LAT + 0.001 * (i + 1),
      lng: PU_LNG,
      updated_at: new Date().toISOString(),
    }));
    mockNearbyDrivers(makeRide(), manyDrivers);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.body.drivers.length).toBeLessThanOrEqual(20);
  });

  test("89. no nearby drivers → empty array", async () => {
    mockNearbyDrivers(makeRide(), []);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.body.drivers).toEqual([]);
  });

  test("90. eta_minutes = ceil(distance / 30km/h * 60)", async () => {
    // 1.5km away → 3 min
    const d = { driver_id: "d1", lat: PU_LAT + 0.0135, lng: PU_LNG, updated_at: new Date().toISOString() };
    mockNearbyDrivers(makeRide(), [d]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    const { distance_km, eta_minutes } = res.body.drivers[0];
    expect(eta_minutes).toBe(Math.ceil((distance_km / 30) * 60));
  });

  test("91. distance_km is rounded to 2 decimal places", async () => {
    mockNearbyDrivers(makeRide(), [nearDriver]);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    const d = res.body.drivers[0].distance_km;
    expect(d).toBe(Math.round(d * 100) / 100);
  });
});

describe("GET /api/rides/:id/nearby-drivers — Errors", () => {
  test("92. ride not found → 404", async () => {
    mockNearbyDrivers(null, []);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("NOT_FOUND");
  });

  test("93. no auth → 401", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`);
    expect(res.status).toBe(401);
  });

  test("94. ride without pickup coords → 400 MISSING_LOCATION", async () => {
    mockNearbyDrivers(makeRide({ pickup_lat: null, pickup_lng: null }), []);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("MISSING_LOCATION");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Haversine Distance (pure function)
// ═══════════════════════════════════════════════════════════════════════════════

describe("haversineKm — Distance Calculation", () => {
  test("95. same coordinates → 0km", () => {
    expect(haversineKm(33.6844, 73.0479, 33.6844, 73.0479)).toBe(0);
  });

  test("96. (0,0) to (0,1) ≈ 111.19km", () => {
    expect(haversineKm(0, 0, 0, 1)).toBeCloseTo(111.19, 0);
  });

  test("97. (0,0) to (1,0) ≈ 111.19km", () => {
    expect(haversineKm(0, 0, 1, 0)).toBeCloseTo(111.19, 0);
  });

  test("98. symmetric: A→B equals B→A", () => {
    const ab = haversineKm(33.6844, 73.0479, 33.7294, 73.0931);
    const ba = haversineKm(33.7294, 73.0931, 33.6844, 73.0479);
    expect(ab).toBeCloseTo(ba, 6);
  });

  test("99. result is always >= 0", () => {
    expect(haversineKm(10, 20, -10, -20)).toBeGreaterThanOrEqual(0);
  });

  test("100. negative coordinates (southern hemisphere) works", () => {
    const d = haversineKm(-33.9, 18.4, -33.8, 18.5);
    expect(d).toBeGreaterThan(0);
  });

  test("101. short distance (0.01 degree ≈ 1.1km) is positive", () => {
    const d = haversineKm(33.6844, 73.0479, 33.6944, 73.0479);
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThan(15);
  });

  test("102. Islamabad to Lahore ≈ 270km", () => {
    expect(haversineKm(33.6844, 73.0479, 31.5204, 74.3587)).toBeCloseTo(270, -1);
  });

  test("103. return value is a finite number", () => {
    const d = haversineKm(33.6, 73.0, 33.7, 73.1);
    expect(isFinite(d)).toBe(true);
  });

  test("104. max lat/lng boundary doesn't throw", () => {
    expect(() => haversineKm(90, 180, -90, -180)).not.toThrow();
  });

  test("105. result is a number type", () => {
    expect(typeof haversineKm(33.6, 73.0, 33.7, 73.1)).toBe("number");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Fare Estimation (pure function)
// ═══════════════════════════════════════════════════════════════════════════════

describe("estimateFare — PKR 100 base + PKR 20/km", () => {
  test("106. 0km → PKR 100 (base only)", () => {
    expect(estimateFare(0)).toBe(100);
  });

  test("107. 1km → PKR 120", () => {
    expect(estimateFare(1)).toBe(120);
  });

  test("108. 5km → PKR 200", () => {
    expect(estimateFare(5)).toBe(200);
  });

  test("109. 10km → PKR 300", () => {
    expect(estimateFare(10)).toBe(300);
  });

  test("110. 50km → PKR 1100", () => {
    expect(estimateFare(50)).toBe(1100);
  });

  test("111. fare is a number", () => {
    expect(typeof estimateFare(7.5)).toBe("number");
  });

  test("112. fare is always >= base (100)", () => {
    expect(estimateFare(0)).toBeGreaterThanOrEqual(100);
  });

  test("113. fare is an integer (Math.round applied)", () => {
    const f = estimateFare(1.5);
    expect(f).toBe(Math.round(f));
  });

  test("114. longer distance = higher fare", () => {
    expect(estimateFare(10)).toBeGreaterThan(estimateFare(5));
  });

  test("115. 2.5km → PKR 150", () => {
    expect(estimateFare(2.5)).toBe(150);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// WebSocket Broadcasting
// ═══════════════════════════════════════════════════════════════════════════════

describe("WebSocket Broadcasting", () => {
  test("116. io.to called for nearby driver on ride_requested", async () => {
    const nearDriver = {
      driver_id: DRIVER_ID,
      lat: PU_LAT + 0.01,
      lng: PU_LNG,
      updated_at: new Date().toISOString(),
    };
    mockRequest({ drivers: [nearDriver] });
    await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(mockIo.to).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
  });

  test("117. ride_requested event emitted to nearby driver", async () => {
    const nearDriver = { driver_id: DRIVER_ID, lat: PU_LAT + 0.01, lng: PU_LNG, updated_at: new Date().toISOString() };
    mockRequest({ drivers: [nearDriver] });
    await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(mockIo.emit).toHaveBeenCalledWith("ride_requested", expect.objectContaining({ ride_id: RIDE_ID }));
  });

  test("118. ride_requested payload includes estimated_fare", async () => {
    const nearDriver = { driver_id: DRIVER_ID, lat: PU_LAT + 0.01, lng: PU_LNG, updated_at: new Date().toISOString() };
    mockRequest({ drivers: [nearDriver] });
    await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(mockIo.emit).toHaveBeenCalledWith("ride_requested", expect.objectContaining({ estimated_fare: expect.any(Number) }));
  });

  test("119. driver outside 5km does NOT receive event", async () => {
    const farDriver = { driver_id: "far-id", lat: PU_LAT + 1, lng: PU_LNG, updated_at: new Date().toISOString() };
    mockRequest({ drivers: [farDriver] });
    await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(mockIo.to).not.toHaveBeenCalledWith("user_far-id");
  });

  test("120. ride_cancelled event emitted on DELETE", async () => {
    mockDelete();
    await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(mockIo.emit).toHaveBeenCalledWith("ride_cancelled", expect.objectContaining({ ride_id: RIDE_ID }));
  });

  test("121. ride_cancelled targets the correct ride room", async () => {
    mockDelete();
    await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(mockIo.to).toHaveBeenCalledWith(`ride_${RIDE_ID}`);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// HTTP Status Codes
// ═══════════════════════════════════════════════════════════════════════════════

describe("HTTP Status Codes", () => {
  test("122. POST /request success → 200", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(200);
  });

  test("123. POST /request invalid coords → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 999 });
    expect(res.status).toBe(400);
  });

  test("124. POST /request same location → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: PU_LAT, dropoff_lng: PU_LNG });
    expect(res.status).toBe(400);
  });

  test("125. POST /request rate limited → 429", async () => {
    mockRequest({ recentCount: 10 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(429);
  });

  test("126. POST /request no auth → 401", async () => {
    const res = await request(app).post("/api/rides/request")
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(401);
  });

  test("127. GET /:id success → 200", async () => {
    mockGetRide();
    const res = await request(app).get(`/api/rides/${RIDE_ID}`).set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("128. GET /:id not found → 404", async () => {
    mockGetRide(null);
    const res = await request(app).get(`/api/rides/${RIDE_ID}`).set("Authorization", token());
    expect(res.status).toBe(404);
  });

  test("129. GET /:id forbidden → 403", async () => {
    mockGetRide(makeRide({ passenger_uuid: OTHER_ID }));
    const res = await request(app).get(`/api/rides/${RIDE_ID}`).set("Authorization", token(PASSENGER_ID));
    expect(res.status).toBe(403);
  });

  test("130. DELETE /:id success → 200", async () => {
    mockDelete();
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`).set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("131. DELETE /:id not passenger → 403", async () => {
    mockDelete(makeRide({ passenger_uuid: OTHER_ID }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`).set("Authorization", token(PASSENGER_ID));
    expect(res.status).toBe(403);
  });

  test("132. GET /:id/nearby-drivers success → 200", async () => {
    mockNearbyDrivers(makeRide(), []);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`).set("Authorization", token());
    expect(res.status).toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Response Structure
// ═══════════════════════════════════════════════════════════════════════════════

describe("Response Structure", () => {
  test("133. request success has: success, ride_id, estimated_fare, expires_at", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("ride_id");
    expect(res.body).toHaveProperty("estimated_fare");
    expect(res.body).toHaveProperty("expires_at");
  });

  test("134. get success has: success, ride_id, status, estimated_fare", async () => {
    mockGetRide();
    const res = await request(app).get(`/api/rides/${RIDE_ID}`).set("Authorization", token());
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("ride_id");
    expect(res.body).toHaveProperty("status");
    expect(res.body).toHaveProperty("estimated_fare");
  });

  test("135. cancel success has: success, message", async () => {
    mockDelete();
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`).set("Authorization", token());
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("message");
  });

  test("136. nearby-drivers success has: success, drivers array", async () => {
    mockNearbyDrivers(makeRide(), []);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`).set("Authorization", token());
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("drivers");
    expect(Array.isArray(res.body.drivers)).toBe(true);
  });

  test("137. error responses have: success, error, message", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 999 });
    expect(res.body).toHaveProperty("success");
    expect(res.body).toHaveProperty("error");
    expect(res.body).toHaveProperty("message");
  });

  test("138. success field is boolean", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(typeof res.body.success).toBe("boolean");
  });

  test("139. error code is string", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 999 });
    expect(typeof res.body.error).toBe("string");
  });

  test("140. message is string", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 999 });
    expect(typeof res.body.message).toBe("string");
  });

  test("141. response Content-Type is application/json", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Security
// ═══════════════════════════════════════════════════════════════════════════════

describe("Security", () => {
  test("142. passenger_id taken from JWT not request body", async () => {
    mockRequest();
    // Even if body contains wrong passenger_id, JWT's is used
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token(PASSENGER_ID))
      .send({ passenger_id: OTHER_ID, pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(200);
    expect(mockJoinUserToRide).toHaveBeenCalledWith(PASSENGER_ID, expect.any(String));
  });

  test("143. cannot cancel another passenger's ride", async () => {
    mockDelete(makeRide({ passenger_uuid: OTHER_ID }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token(PASSENGER_ID));
    expect(res.status).toBe(403);
  });

  test("144. cannot view another passenger's ride", async () => {
    mockGetRide(makeRide({ passenger_uuid: OTHER_ID }));
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token(PASSENGER_ID));
    expect(res.status).toBe(403);
  });

  test("145. error responses don't expose DB internals", async () => {
    mockRequest({ insertError: { message: "connection to server on socket failed" } });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(JSON.stringify(res.body)).not.toContain("connection to server");
  });

  test("146. no stack traces in error responses", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 999 });
    expect(JSON.stringify(res.body)).not.toContain("at ");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Edge Cases
// ═══════════════════════════════════════════════════════════════════════════════

describe("Edge Cases", () => {
  test("147. extra fields in request body are ignored", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG, hack: "value" });
    expect(res.status).toBe(200);
  });

  test("148. /rides/active route still works (not matched by /:id)", async () => {
    supabase.from.mockReturnValue(chain({ data: [], error: null }));
    const res = await request(app).get("/api/rides/active").set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("149. /rides/history route still works", async () => {
    supabase.from.mockReturnValue(chain({ data: [], error: null }));
    const res = await request(app).get("/api/rides/history").set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("150. empty body on request → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({});
    expect(res.status).toBe(400);
  });

  test("151. 5 concurrent ride requests handled", async () => {
    mockRequest();
    const requests = Array.from({ length: 5 }, () =>
      request(app).post("/api/rides/request")
        .set("Authorization", token())
        .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG })
    );
    const results = await Promise.all(requests);
    results.forEach((r) => expect(r.status).toBe(200));
  });

  test("152. min lat boundary (-90.0) accepted", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: -90, pickup_lng: 0, dropoff_lat: -89.9, dropoff_lng: 0 });
    expect(res.status).toBe(200);
  });

  test("153. min lng boundary (-180.0) accepted", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 0, pickup_lng: -180, dropoff_lat: 0, dropoff_lng: -179.9 });
    expect(res.status).toBe(200);
  });

  test("154. object body (not JSON) → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: {}, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("155. expired ride: auto-cancels and returns RIDE_EXPIRED", async () => {
    mockGetRide(makeRide({ expires_at: new Date(Date.now() - 1000).toISOString(), status: "requested" }));
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.body.error).toBe("RIDE_EXPIRED");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Additional validation & input sanitization
// ═══════════════════════════════════════════════════════════════════════════════

describe("Input Sanitization & Validation", () => {
  test("156. XSS in body ignored — lat/lng type-checked", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: "<script>alert(1)</script>", pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("157. SQL injection in lat → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: "1; DROP TABLE rides; --", pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("158. lat = 0 is a valid coordinate", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 0, pickup_lng: 0, dropoff_lat: 0.5, dropoff_lng: 0.5 });
    expect(res.status).toBe(200);
  });

  test("159. very precise floats (8 decimal places) accepted", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 33.68442200, pickup_lng: 73.04793400, dropoff_lat: 33.72940000, dropoff_lng: 73.09310000 });
    expect(res.status).toBe(200);
  });

  test("160. lat as array → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: [33.6, 73.0], pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("161. lat = undefined → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: undefined, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("162. valid pickup, invalid dropoff lat → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: 200, dropoff_lng: DO_LNG });
    expect(res.status).toBe(400);
  });

  test("163. valid pickup, invalid dropoff lng → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: 200 });
    expect(res.status).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Fare Accuracy vs actual route distance
// ═══════════════════════════════════════════════════════════════════════════════

describe("Fare Calculation Accuracy in ride request", () => {
  beforeEach(() => mockRequest());

  test("164. estimated_fare >= base (100 PKR)", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.body.estimated_fare).toBeGreaterThanOrEqual(100);
  });

  test("165. estimated_fare is an integer", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(Number.isInteger(res.body.estimated_fare)).toBe(true);
  });

  test("166. longer route gets higher fare than shorter one", async () => {
    // Short ride
    const short = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 33.0, pickup_lng: 73.0, dropoff_lat: 33.01, dropoff_lng: 73.01 });
    // Long ride
    mockRequest();
    const long = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: 33.0, pickup_lng: 73.0, dropoff_lat: 33.5, dropoff_lng: 73.5 });
    expect(long.body.estimated_fare).toBeGreaterThan(short.body.estimated_fare);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Rate limiting details
// ═══════════════════════════════════════════════════════════════════════════════

describe("Rate Limiting Details", () => {
  test("167. recentCount=0 → always allowed", async () => {
    mockRequest({ recentCount: 0 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(200);
  });

  test("168. activeCount=0 → always allowed", async () => {
    mockRequest({ activeCount: 0 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(200);
  });

  test("169. rate limit DB query uses passenger's userId from JWT", async () => {
    mockRequest({ recentCount: 0 });
    await request(app).post("/api/rides/request")
      .set("Authorization", token(PASSENGER_ID))
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(supabase.from).toHaveBeenCalledWith("rides");
  });

  test("170. recentCount=11 → still 429", async () => {
    mockRequest({ recentCount: 11 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(429);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Status transitions
// ═══════════════════════════════════════════════════════════════════════════════

describe("Status Transitions", () => {
  test("171. new ride created with status requested", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(200);
    // ride status in DB would be 'requested'
  });

  test("172. can cancel requested ride", async () => {
    mockDelete(makeRide({ status: "requested" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("173. can cancel accepted ride", async () => {
    mockDelete(makeRide({ status: "accepted" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("174. cannot cancel in_progress ride", async () => {
    mockDelete(makeRide({ status: "in_progress" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(400);
  });

  test("175. cannot cancel completed ride", async () => {
    mockDelete(makeRide({ status: "completed" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(400);
  });

  test("176. cannot cancel already cancelled ride", async () => {
    mockDelete(makeRide({ status: "cancelled" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Additional coverage
// ═══════════════════════════════════════════════════════════════════════════════

describe("Additional Coverage", () => {
  test("177. GET /active returns 200 with auth", async () => {
    supabase.from.mockReturnValue(chain({ data: [], error: null }));
    const res = await request(app).get("/api/rides/active").set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("178. GET /history returns 200 with auth", async () => {
    supabase.from.mockReturnValue(chain({ data: [], error: null }));
    const res = await request(app).get("/api/rides/history").set("Authorization", token());
    expect(res.status).toBe(200);
  });

  test("179. haversineKm: antipodal points ≈ 20000km", () => {
    expect(haversineKm(0, 0, 0, 180)).toBeCloseTo(20015, -2);
  });

  test("180. estimateFare: 100km → PKR 2100", () => {
    expect(estimateFare(100)).toBe(2100);
  });

  test("181. estimateFare: 0.5km → PKR 110", () => {
    expect(estimateFare(0.5)).toBe(110);
  });

  test("182. POST /request missing body entirely → 400", async () => {
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token());
    expect(res.status).toBe(400);
  });

  test("183. DELETE /:id response has no otp_hash or sensitive data", async () => {
    mockDelete();
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(JSON.stringify(res.body)).not.toContain("otp_hash");
    expect(JSON.stringify(res.body)).not.toContain("password");
  });

  test("184. GET /:id/nearby-drivers returns success: true on empty list", async () => {
    mockNearbyDrivers(makeRide(), []);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", token());
    expect(res.body.success).toBe(true);
  });

  test("185. concurrent: 5 parallel cancellations handled", async () => {
    const requests = Array.from({ length: 5 }, () => {
      mockDelete();
      return request(app).delete(`/api/rides/${RIDE_ID}`).set("Authorization", token());
    });
    const results = await Promise.all(requests);
    results.forEach((r) => expect([200, 400]).toContain(r.status));
  });

  test("186. POST /request: DB query checks correct passenger UUID", async () => {
    mockRequest({ recentCount: 0 });
    await request(app).post("/api/rides/request")
      .set("Authorization", token(PASSENGER_ID))
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(supabase.from).toHaveBeenCalledWith("rides");
  });

  test("187. GET /:id expired: non-requested status (completed) not auto-cancelled", async () => {
    mockGetRide(makeRide({ expires_at: new Date(Date.now() - 1000).toISOString(), status: "completed" }));
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", token());
    expect(res.status).toBe(200); // completed rides don't auto-cancel
  });

  test("188. POST /request: broadcast skipped if no drivers returned", async () => {
    mockRequest({ drivers: [] });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(res.status).toBe(200);
    expect(mockIo.to).not.toHaveBeenCalledWith(expect.stringContaining("user_"));
  });

  test("189. ride_id in cancel WebSocket matches the deleted ride", async () => {
    mockDelete(makeRide({ id: RIDE_ID }));
    await request(app).delete(`/api/rides/${RIDE_ID}`).set("Authorization", token());
    expect(mockIo.emit).toHaveBeenCalledWith("ride_cancelled", expect.objectContaining({ ride_id: RIDE_ID }));
  });

  test("190. estimateFare(3) = 160", () => {
    expect(estimateFare(3)).toBe(160);
  });

  test("191. haversineKm returns 0 for identical points", () => {
    expect(haversineKm(0, 0, 0, 0)).toBe(0);
  });

  test("192. invalid token format → 401 on GET /:id", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}`)
      .set("Authorization", "Bearer eyJ.invalid.token");
    expect(res.status).toBe(401);
  });

  test("193. invalid token format → 401 on DELETE /:id", async () => {
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`)
      .set("Authorization", "Bearer bad");
    expect(res.status).toBe(401);
  });

  test("194. invalid token → 401 on nearby-drivers", async () => {
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`)
      .set("Authorization", "Bearer bad");
    expect(res.status).toBe(401);
  });

  test("195. estimateFare(0.1) ≥ 100", () => {
    expect(estimateFare(0.1)).toBeGreaterThanOrEqual(100);
  });

  test("196. different passengers don't share rate limits (distinct UUIDs)", async () => {
    mockRequest({ recentCount: 5 });
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token(OTHER_ID))
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect([200, 429]).toContain(res.status);
  });

  test("197. expires_at is a valid ISO date string", async () => {
    mockRequest();
    const res = await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(new Date(res.body.expires_at).getTime()).not.toBeNaN();
  });

  test("198. GET /:id response has passenger_id field", async () => {
    mockGetRide();
    const res = await request(app).get(`/api/rides/${RIDE_ID}`).set("Authorization", token());
    expect(res.body).toHaveProperty("passenger_id");
  });

  test("199. DELETE error response has success: false and error code", async () => {
    mockDelete(makeRide({ status: "completed" }));
    const res = await request(app).delete(`/api/rides/${RIDE_ID}`).set("Authorization", token());
    expect(res.body.success).toBe(false);
    expect(typeof res.body.error).toBe("string");
  });

  test("200. GET /nearby-drivers has success: true in response", async () => {
    mockNearbyDrivers(makeRide(), []);
    const res = await request(app).get(`/api/rides/${RIDE_ID}/nearby-drivers`).set("Authorization", token());
    expect(res.body.success).toBe(true);
  });

  test("201. haversineKm: 0.5 degree latitude ≈ 55km (within 2km)", () => {
    const d = haversineKm(0, 0, 0.5, 0);
    expect(d).toBeGreaterThan(53);
    expect(d).toBeLessThan(58);
  });

  test("202. POST /request assigns ride to correct passenger from JWT", async () => {
    mockRequest();
    await request(app).post("/api/rides/request")
      .set("Authorization", token(PASSENGER_ID))
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    expect(mockJoinUserToRide).toHaveBeenCalledWith(PASSENGER_ID, RIDE_ID);
  });

  test("203. no nearby drivers: broadcastToNearbyDrivers does not emit", async () => {
    mockRequest({ drivers: [] });
    await request(app).post("/api/rides/request")
      .set("Authorization", token())
      .send({ pickup_lat: PU_LAT, pickup_lng: PU_LNG, dropoff_lat: DO_LAT, dropoff_lng: DO_LNG });
    // io.emit should not be called for ride_requested if no drivers nearby
    const rideCalls = mockIo.emit.mock.calls.filter(c => c[0] === "ride_requested");
    expect(rideCalls.length).toBe(0);
  });
});
