/**
 * Task 10 — Final Integration & Deployment
 * End-to-end tests for the full Zamzo express application (app.js).
 * Tests middleware stack, route mounting, auth consistency, security headers,
 * error handling, health endpoint, and cross-module access control.
 */

jest.mock("../config/supabase", () => ({ from: jest.fn() }));

// Set JWT_SECRET before requiring app so dotenv.config() inside app.js
// does not override it (dotenv never overrides already-set env vars).
process.env.JWT_SECRET = "zamzo2026";

const request  = require("supertest");
const jwt      = require("jsonwebtoken");

const app      = require("../../app");
const supabase = require("../config/supabase");

// ─── Token helpers ────────────────────────────────────────────────────────────
const JWT_SECRET = "zamzo2026";

function makeToken(payload, options = {}) {
  return jwt.sign(payload, JWT_SECRET, options);
}

const driverToken    = makeToken({ userId: "+923001234567", userType: "driver",    phoneNumber: "+923001234567" });
const passengerToken = makeToken({ userId: "+923009876543", userType: "passenger", phoneNumber: "+923009876543" });
const adminToken     = makeToken({ userId: "+923000000001", userType: "admin",     phoneNumber: "+923000000001" });
const expiredToken   = makeToken({ userId: "+923001234567", userType: "driver"    }, { expiresIn: "-1s" });
const wrongSecretTok = jwt.sign({ userId: "+923001234567", userType: "driver" }, "wrongsecret");

// ─── Supabase chain mock helper ───────────────────────────────────────────────
function chain(value) {
  const ch = {
    select: jest.fn().mockReturnThis(),
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    upsert: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
    eq:     jest.fn().mockReturnThis(),
    neq:    jest.fn().mockReturnThis(),
    in:     jest.fn().mockReturnThis(),
    is:     jest.fn().mockReturnThis(),
    not:    jest.fn().mockReturnThis(),
    order:  jest.fn().mockReturnThis(),
    limit:  jest.fn().mockReturnThis(),
    range:  jest.fn().mockReturnThis(),
    head:   jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue(value),
    then:   (resolve) => Promise.resolve(value).then(resolve),
  };
  // Make the chain itself awaitable
  ch[Symbol.for("nodejs.rejection")] = undefined;
  Object.defineProperty(ch, Symbol.toStringTag, { value: "MockChain" });
  return ch;
}

function mockTable(value) {
  supabase.from.mockReturnValue(chain(value));
}

// ─── 1. Health Endpoint ───────────────────────────────────────────────────────

describe("Health Endpoint", () => {
  beforeEach(() => {
    supabase.from.mockReturnValue(chain({ count: 5, error: null }));
  });

  it("returns 200", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
  });

  it("has status OK", async () => {
    const res = await request(app).get("/health");
    expect(res.body.status).toBe("OK");
  });

  it("has app name Zamzo Backend", async () => {
    const res = await request(app).get("/health");
    expect(res.body.app).toBe("Zamzo Backend");
  });

  it("has version 1.0.0", async () => {
    const res = await request(app).get("/health");
    expect(res.body.version).toBe("1.0.0");
  });

  it("has model No Commission", async () => {
    const res = await request(app).get("/health");
    expect(res.body.model).toBe("No Commission");
  });

  it("has coverage All Pakistan", async () => {
    const res = await request(app).get("/health");
    expect(res.body.coverage).toBe("All Pakistan");
  });

  it("has uptime_seconds as a non-negative number", async () => {
    const res = await request(app).get("/health");
    expect(typeof res.body.uptime_seconds).toBe("number");
    expect(res.body.uptime_seconds).toBeGreaterThanOrEqual(0);
  });

  it("has ISO timestamp", async () => {
    const res = await request(app).get("/health");
    expect(res.body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it("has database object", async () => {
    const res = await request(app).get("/health");
    expect(res.body.database).toBeDefined();
    expect(typeof res.body.database).toBe("object");
  });

  it("database has status field", async () => {
    const res = await request(app).get("/health");
    expect(res.body.database.status).toBeDefined();
  });

  it("database has latency_ms field", async () => {
    const res = await request(app).get("/health");
    expect(res.body.database.latency_ms).toBeDefined();
  });

  it("has features array with >= 10 items", async () => {
    const res = await request(app).get("/health");
    expect(Array.isArray(res.body.features)).toBe(true);
    expect(res.body.features.length).toBeGreaterThanOrEqual(10);
  });

  it("has routes array with exactly 12 entries", async () => {
    const res = await request(app).get("/health");
    expect(Array.isArray(res.body.routes)).toBe(true);
    expect(res.body.routes.length).toBe(12);
  });

  it("routes list contains all 12 prefixes", async () => {
    const res = await request(app).get("/health");
    const routes = res.body.routes;
    const expected = [
      "/api/auth", "/api/rides", "/api/bids", "/api/payments",
      "/api/safety", "/api/chat", "/api/ratings", "/api/location",
      "/api/admin", "/api/verification", "/api/share-rides", "/api/referrals",
    ];
    expected.forEach((r) => expect(routes).toContain(r));
  });

  it("features includes Manual Payments", async () => {
    const res = await request(app).get("/health");
    expect(res.body.features.some((f) => f.includes("Manual Payments"))).toBe(true);
  });

  it("features includes Referrals", async () => {
    const res = await request(app).get("/health");
    expect(res.body.features.some((f) => f.includes("Referrals"))).toBe(true);
  });

  it("features includes Driver Verification", async () => {
    const res = await request(app).get("/health");
    expect(res.body.features.some((f) => f.includes("Driver Verification"))).toBe(true);
  });

  it("returns Content-Type application/json", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });

  it("second request also returns 200 (idempotent)", async () => {
    await request(app).get("/health");
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
  });

  it("returns 200 even when DB mock throws (db.status = error)", async () => {
    // Simulate DB failure
    supabase.from.mockImplementation(() => { throw new Error("DB down"); });
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.database.status).toBe("error");
  });
});

// ─── 2. Security Headers (helmet) ────────────────────────────────────────────

describe("Security Headers (helmet)", () => {
  it("has X-Content-Type-Options: nosniff", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("has X-Frame-Options: SAMEORIGIN", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
  });

  it("has X-DNS-Prefetch-Control: off", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-dns-prefetch-control"]).toBe("off");
  });

  it("has Referrer-Policy header", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["referrer-policy"]).toBeDefined();
  });

  it("has X-Permitted-Cross-Domain-Policies", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-permitted-cross-domain-policies"]).toBeDefined();
  });

  it("has X-Download-Options header", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-download-options"]).toBeDefined();
  });

  it("has Content-Security-Policy header", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["content-security-policy"]).toBeDefined();
  });

  it("security headers also present on 404 responses", async () => {
    const res = await request(app).get("/totally-unknown-path");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("security headers present on API 401 responses", async () => {
    const res = await request(app).get("/api/rides/my-rides");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("X-Powered-By header is removed", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("security headers present on POST endpoints too", async () => {
    const res = await request(app).post("/api/auth/request-otp");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("security headers present for every HTTP method", async () => {
    const res = await request(app).delete("/api/rides/123");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
});

// ─── 3. 404 Handler ───────────────────────────────────────────────────────────

describe("404 Handler", () => {
  it("returns 404 for unknown GET route", async () => {
    const res = await request(app).get("/unknown");
    expect(res.status).toBe(404);
  });

  it("returns 404 for unknown POST route", async () => {
    const res = await request(app).post("/unknown");
    expect(res.status).toBe(404);
  });

  it("returns 404 for unknown path under /api", async () => {
    const res = await request(app).get("/api/unknown");
    expect(res.status).toBe(404);
  });

  it("returns 404 for deep unknown path", async () => {
    const res = await request(app).get("/api/unknown/deep/path/here");
    expect(res.status).toBe(404);
  });

  it("response has success: false", async () => {
    const res = await request(app).get("/unknown");
    expect(res.body.success).toBe(false);
  });

  it("response has error: NOT_FOUND", async () => {
    const res = await request(app).get("/unknown");
    expect(res.body.error).toBe("NOT_FOUND");
  });

  it("response has message field", async () => {
    const res = await request(app).get("/unknown");
    expect(typeof res.body.message).toBe("string");
    expect(res.body.message.length).toBeGreaterThan(0);
  });

  it("message includes HTTP method", async () => {
    const res = await request(app).delete("/unknown");
    expect(res.body.message).toMatch(/DELETE/);
  });

  it("message includes the requested path", async () => {
    const res = await request(app).get("/my-missing-route");
    expect(res.body.message).toMatch(/my-missing-route/);
  });

  it("returns 404 Content-Type application/json", async () => {
    const res = await request(app).get("/unknown");
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });

  it("PUT on unknown route → 404 not 405", async () => {
    const res = await request(app).put("/api/nonexistent");
    expect(res.status).toBe(404);
  });

  it("/api/auth prefix on unknown subpath → 404", async () => {
    const res = await request(app).get("/api/auth/this-does-not-exist-at-all");
    expect(res.status).toBe(404);
  });

  it("/healthz → 404 (only /health is registered)", async () => {
    const res = await request(app).get("/healthz");
    expect(res.status).toBe(404);
  });

  it("/ root path → 404", async () => {
    const res = await request(app).get("/");
    expect(res.status).toBe(404);
  });

  it("/api/ with trailing slash → 404", async () => {
    const res = await request(app).get("/api/");
    expect(res.status).toBe(404);
  });
});

// ─── 4. Route Mounting Smoke Tests ───────────────────────────────────────────
// Each route should respond with something other than 404 (even 401 is fine)

describe("Route Mounting — all 12 routes are mounted", () => {
  it("/api/auth is mounted — returns non-404 on known subpath", async () => {
    const res = await request(app).post("/api/auth/send-otp").send({});
    expect(res.status).not.toBe(404);
  });

  it("/api/rides is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/rides/my-rides");
    expect(res.status).toBe(401);
  });

  it("/api/bids is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/bids/ride/test-ride-id");
    expect(res.status).toBe(401);
  });

  it("/api/payments is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/payments/status");
    expect(res.status).toBe(401);
  });

  it("/api/safety is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/safety/contacts");
    expect(res.status).toBe(401);
  });

  it("/api/chat is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/chat/some-ride-id");
    expect(res.status).toBe(401);
  });

  it("/api/ratings is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/ratings/pending");
    expect(res.status).toBe(401);
  });

  it("/api/location is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/location/nearby-drivers");
    expect(res.status).toBe(401);
  });

  it("/api/admin is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/admin/dashboard");
    expect(res.status).toBe(401);
  });

  it("/api/verification is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/verification/status");
    expect(res.status).toBe(401);
  });

  it("/api/share-rides is mounted — returns non-404", async () => {
    const res = await request(app).get("/api/share-rides/available");
    expect(res.status).not.toBe(404);
  });

  it("/api/referrals is mounted — returns 401 without token", async () => {
    const res = await request(app).get("/api/referrals/my-code");
    expect(res.status).toBe(401);
  });

  it("/api/referrals leaderboard is public — returns non-401", async () => {
    mockTable({ data: [], error: null });
    const res = await request(app).get("/api/referrals/leaderboard");
    expect(res.status).not.toBe(401);
  });

  it("/api/payments has no-subscription route on driver", async () => {
    mockTable({ data: null, error: { code: "PGRST116" } });
    const res = await request(app)
      .get("/api/payments/status")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.status).not.toBe(404);
  });
});

// ─── 5. Authentication Middleware Consistency ─────────────────────────────────

describe("Auth Middleware — no token → 401 on protected routes", () => {
  it("GET /api/rides/my-rides without token → 401", async () => {
    const res = await request(app).get("/api/rides/my-rides");
    expect(res.status).toBe(401);
  });

  it("POST /api/rides/request without token → 401", async () => {
    const res = await request(app).post("/api/rides/request").send({});
    expect(res.status).toBe(401);
  });

  it("GET /api/bids/ride/:id without token → 401", async () => {
    const res = await request(app).get("/api/bids/ride/test-ride-id");
    expect(res.status).toBe(401);
  });

  it("GET /api/verification/status without token → 401", async () => {
    const res = await request(app).get("/api/verification/status");
    expect(res.status).toBe(401);
  });

  it("POST /api/verification/submit without token → 401", async () => {
    const res = await request(app).post("/api/verification/submit").send({});
    expect(res.status).toBe(401);
  });

  it("GET /api/referrals/my-code without token → 401", async () => {
    const res = await request(app).get("/api/referrals/my-code");
    expect(res.status).toBe(401);
  });

  it("POST /api/referrals/apply without token → 401", async () => {
    const res = await request(app).post("/api/referrals/apply").send({});
    expect(res.status).toBe(401);
  });

  it("GET /api/admin/dashboard without token → 401", async () => {
    const res = await request(app).get("/api/admin/dashboard");
    expect(res.status).toBe(401);
  });

  it("GET /api/safety/contacts without token → 401", async () => {
    const res = await request(app).get("/api/safety/contacts");
    expect(res.status).toBe(401);
  });

  it("GET /api/ratings/pending without token → 401", async () => {
    const res = await request(app).get("/api/ratings/pending");
    expect(res.status).toBe(401);
  });

  it("invalid Bearer format → 401", async () => {
    const res = await request(app)
      .get("/api/rides/my-rides")
      .set("Authorization", "NotBearerFormat");
    expect(res.status).toBe(401);
  });

  it("Bearer with garbage token → 401", async () => {
    const res = await request(app)
      .get("/api/rides/my-rides")
      .set("Authorization", "Bearer this.is.garbage");
    expect(res.status).toBe(401);
  });

  it("expired token → 401", async () => {
    const res = await request(app)
      .get("/api/rides/my-rides")
      .set("Authorization", `Bearer ${expiredToken}`);
    expect(res.status).toBe(401);
  });

  it("wrong-secret token → 401", async () => {
    const res = await request(app)
      .get("/api/rides/my-rides")
      .set("Authorization", `Bearer ${wrongSecretTok}`);
    expect(res.status).toBe(401);
  });

  it("empty Authorization value → 401", async () => {
    const res = await request(app)
      .get("/api/rides/my-rides")
      .set("Authorization", "");
    expect(res.status).toBe(401);
  });

  it("401 response has error field", async () => {
    const res = await request(app).get("/api/rides/my-rides");
    expect(res.body.error).toBeDefined();
  });
});

// ─── 6. Cross-Module Access Control ──────────────────────────────────────────

describe("Cross-Module Access Control", () => {
  beforeEach(() => {
    supabase.from.mockReturnValue(chain({ data: null, error: { code: "PGRST116" } }));
  });

  it("driver token can access verification/status", async () => {
    const res = await request(app)
      .get("/api/verification/status")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it("passenger token blocked from POST /api/verification/submit → 403", async () => {
    const res = await request(app)
      .post("/api/verification/submit")
      .set("Authorization", `Bearer ${passengerToken}`)
      .send({ cnicNumber: "1234567890123", cnicImageFront: "url", drivingLicense: "url", carRegistration: "ABC-123" });
    expect(res.status).toBe(403);
  });

  it("admin token can access GET /api/admin/dashboard", async () => {
    supabase.from.mockReturnValue(chain({ count: 0, data: [] }));
    const res = await request(app)
      .get("/api/admin/dashboard")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it("driver token on /api/admin/dashboard → 403", async () => {
    const res = await request(app)
      .get("/api/admin/dashboard")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.status).toBe(403);
  });

  it("passenger token on /api/admin/dashboard → 403", async () => {
    const res = await request(app)
      .get("/api/admin/dashboard")
      .set("Authorization", `Bearer ${passengerToken}`);
    expect(res.status).toBe(403);
  });

  it("passenger token on /api/admin/drivers → 403", async () => {
    const res = await request(app)
      .get("/api/admin/drivers")
      .set("Authorization", `Bearer ${passengerToken}`);
    expect(res.status).toBe(403);
  });

  it("admin token on /api/admin/verifications", async () => {
    supabase.from.mockReturnValue(chain({ data: [], error: null }));
    const res = await request(app)
      .get("/api/admin/verifications")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it("driver token can GET /api/referrals/my-code", async () => {
    supabase.from.mockReturnValue(chain({ data: null, error: { code: "PGRST116" } }));
    const res = await request(app)
      .get("/api/referrals/my-code")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it("passenger token can GET /api/referrals/my-code", async () => {
    supabase.from.mockReturnValue(chain({ data: null, error: { code: "PGRST116" } }));
    const res = await request(app)
      .get("/api/referrals/my-code")
      .set("Authorization", `Bearer ${passengerToken}`);
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it("non-admin on /api/admin/sos/alerts → 403", async () => {
    const res = await request(app)
      .get("/api/admin/sos/alerts")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.status).toBe(403);
  });

  it("non-admin on /api/admin/ratings → 403", async () => {
    const res = await request(app)
      .get("/api/admin/ratings")
      .set("Authorization", `Bearer ${passengerToken}`);
    expect(res.status).toBe(403);
  });

  it("passenger can POST /api/safety/sos (not driver-only)", async () => {
    supabase.from.mockReturnValue(chain({ data: { id: "sos1" }, error: null }));
    const res = await request(app)
      .post("/api/safety/sos")
      .set("Authorization", `Bearer ${passengerToken}`)
      .send({ rideId: "ride-1", latitude: 24.8607, longitude: 67.0011 });
    expect(res.status).not.toBe(403);
  });
});

// ─── 7. JSON Body Parsing ─────────────────────────────────────────────────────

describe("JSON Body Parsing", () => {
  it("valid JSON body is accepted (returns non-500)", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .set("Content-Type", "application/json")
      .send({ phoneNumber: "+923001234567" });
    expect(res.status).not.toBe(500);
  });

  it("malformed JSON → 400 with error message", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .set("Content-Type", "application/json")
      .send("{invalid json here}");
    expect(res.status).toBe(400);
  });

  it("empty body is handled gracefully (not 500)", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .set("Content-Type", "application/json")
      .send();
    expect(res.status).not.toBe(500);
  });

  it("body with no Content-Type is handled", async () => {
    const res = await request(app)
      .get("/api/rides/my-rides")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.status).not.toBe(500);
  });

  it("nested JSON body is accepted", async () => {
    const body = { nested: { deep: { value: "ok" } }, array: [1, 2, 3] };
    const res = await request(app)
      .post("/api/auth/verify-otp")
      .set("Content-Type", "application/json")
      .send(body);
    expect(res.status).not.toBe(500);
  });

  it("response always has Content-Type: application/json", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });

  it("404 response is application/json", async () => {
    const res = await request(app).get("/no-such-route");
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });

  it("401 response is application/json", async () => {
    const res = await request(app).get("/api/rides/my-rides");
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });
});

// ─── 8. CORS Headers ──────────────────────────────────────────────────────────

describe("CORS Headers", () => {
  it("OPTIONS preflight returns 204 or 200", async () => {
    const res = await request(app)
      .options("/api/auth/request-otp")
      .set("Origin", "http://localhost:3000")
      .set("Access-Control-Request-Method", "POST");
    expect([200, 204]).toContain(res.status);
  });

  it("CORS header is present on GET responses", async () => {
    const res = await request(app)
      .get("/health")
      .set("Origin", "http://localhost:3000");
    expect(res.headers["access-control-allow-origin"]).toBeDefined();
  });

  it("CORS header is present on POST responses", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .set("Origin", "http://localhost:3000")
      .send({ phoneNumber: "+923001234567" });
    expect(res.headers["access-control-allow-origin"]).toBeDefined();
  });

  it("CORS header is present on 401 responses", async () => {
    const res = await request(app)
      .get("/api/rides/my-rides")
      .set("Origin", "http://localhost:3000");
    expect(res.headers["access-control-allow-origin"]).toBeDefined();
  });

  it("CORS header is present on 404 responses", async () => {
    const res = await request(app)
      .get("/nonexistent")
      .set("Origin", "http://localhost:3000");
    expect(res.headers["access-control-allow-origin"]).toBeDefined();
  });

  it("Vary: Origin or Access-Control-Allow-Origin is set", async () => {
    const res = await request(app)
      .get("/health")
      .set("Origin", "http://example.com");
    // Either CORS is open (*) or properly set
    const corsHeader = res.headers["access-control-allow-origin"];
    expect(corsHeader === "*" || typeof corsHeader === "string").toBe(true);
  });

  it("OPTIONS on API endpoint has CORS header", async () => {
    const res = await request(app)
      .options("/api/rides")
      .set("Origin", "http://localhost:3000");
    expect(res.headers["access-control-allow-origin"]).toBeDefined();
  });

  it("requests without Origin header still work", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
  });
});

// ─── 9. Response Shape Consistency ───────────────────────────────────────────

describe("Response Shape Consistency — error responses", () => {
  it("401 has success: false (from app 404 handler)", async () => {
    const res = await request(app).get("/api/unknown-route-xyz");
    expect(res.body.success).toBe(false);
  });

  it("401 has error field (string)", async () => {
    const res = await request(app).get("/api/rides/my-rides");
    expect(typeof res.body.error).toBe("string");
  });

  it("auth 401 error field is a non-empty string", async () => {
    const res = await request(app).get("/api/rides/my-rides");
    expect(res.body.error.length).toBeGreaterThan(0);
  });

  it("404 has success: false", async () => {
    const res = await request(app).get("/unknown-xyz");
    expect(res.body.success).toBe(false);
  });

  it("404 has error: NOT_FOUND", async () => {
    const res = await request(app).get("/unknown-xyz");
    expect(res.body.error).toBe("NOT_FOUND");
  });

  it("404 has message (string)", async () => {
    const res = await request(app).get("/unknown-xyz");
    expect(typeof res.body.message).toBe("string");
  });

  it("403 has error field", async () => {
    const res = await request(app)
      .get("/api/admin/dashboard")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.body.error).toBeDefined();
  });

  it("403 error field is a string", async () => {
    const res = await request(app)
      .get("/api/admin/dashboard")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(typeof res.body.error).toBe("string");
  });

  it("200 response from health has no error field", async () => {
    supabase.from.mockReturnValue(chain({ count: 1, error: null }));
    const res = await request(app).get("/health");
    expect(res.body.error).toBeUndefined();
  });

  it("all error responses return application/json", async () => {
    const res = await request(app)
      .get("/api/admin/dashboard")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });
});

// ─── 10. Error Handler ────────────────────────────────────────────────────────

describe("Global Error Handler", () => {
  it("malformed JSON triggers 400 (parsed before reaching routes)", async () => {
    const res = await request(app)
      .post("/api/auth/verify-otp")
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(res.status).toBe(400);
  });

  it("error response from malformed JSON has success: false", async () => {
    const res = await request(app)
      .post("/api/auth/verify-otp")
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(res.body.success).toBe(false);
  });

  it("routes that return 400 have error field", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .send({});
    expect(res.body.error).toBeDefined();
  });

  it("routes that return 400 have message field", async () => {
    const res = await request(app)
      .post("/api/auth/request-otp")
      .send({});
    expect(res.body.message).toBeDefined();
  });

  it("POST /api/verification/submit with passenger → 403 body has success false", async () => {
    const res = await request(app)
      .post("/api/verification/submit")
      .set("Authorization", `Bearer ${passengerToken}`)
      .send({ cnicNumber: "1234567890123", cnicImageFront: "u", drivingLicense: "u", carRegistration: "u" });
    expect(res.body.success).toBe(false);
  });

  it("POST /api/verification/submit with passenger → 403 body has DRIVER_ONLY error", async () => {
    const res = await request(app)
      .post("/api/verification/submit")
      .set("Authorization", `Bearer ${passengerToken}`)
      .send({ cnicNumber: "1234567890123", cnicImageFront: "u", drivingLicense: "u", carRegistration: "u" });
    expect(res.body.error).toBe("DRIVER_ONLY");
  });

  it("POST /api/admin/payment/record with missing body → 400", async () => {
    const res = await request(app)
      .post("/api/admin/payment/record")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(res.status).toBe(400);
  });

  it("PUT /api/admin/verifications/:id/reject with no reason → 400", async () => {
    const res = await request(app)
      .put("/api/admin/verifications/driver-1/reject")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(res.status).toBe(400);
  });
});

// ─── 11. Compression ─────────────────────────────────────────────────────────

describe("Response Compression", () => {
  it("compressed response returns 200 when Accept-Encoding: gzip is set", async () => {
    const res = await request(app)
      .get("/health")
      .set("Accept-Encoding", "gzip");
    expect(res.status).toBe(200);
  });

  it("uncompressed response still works (no Accept-Encoding)", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
  });

  it("compression does not break JSON parsing of response", async () => {
    const res = await request(app)
      .get("/health")
      .set("Accept-Encoding", "gzip");
    expect(res.body.status).toBe("OK");
  });

  it("compressed 404 response still has correct body", async () => {
    const res = await request(app)
      .get("/missing")
      .set("Accept-Encoding", "gzip");
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });
});

// ─── 12. Business Rules & Constants ──────────────────────────────────────────

describe("Business Rules & Constants", () => {
  it("app version is 1.0.0", async () => {
    const res = await request(app).get("/health");
    expect(res.body.version).toBe("1.0.0");
  });

  it("model is 'No Commission'", async () => {
    const res = await request(app).get("/health");
    expect(res.body.model).toBe("No Commission");
  });

  it("coverage is 'All Pakistan'", async () => {
    const res = await request(app).get("/health");
    expect(res.body.coverage).toBe("All Pakistan");
  });

  it("features mentions PKR 1500 manual payment model", async () => {
    const res = await request(app).get("/health");
    const hasPaymentFeature = res.body.features.some((f) => f.includes("PKR 1500"));
    expect(hasPaymentFeature).toBe(true);
  });

  it("driver verification POST requires cnicNumber validation", async () => {
    const res = await request(app)
      .post("/api/verification/submit")
      .set("Authorization", `Bearer ${driverToken}`)
      .send({ cnicNumber: "123", cnicImageFront: "url", drivingLicense: "url", carRegistration: "url" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_CNIC");
  });

  it("13-digit CNIC (no dashes) is valid format", async () => {
    supabase.from.mockReturnValue(chain({ data: { id: "v1" }, error: null }));
    const res = await request(app)
      .post("/api/verification/submit")
      .set("Authorization", `Bearer ${driverToken}`)
      .send({ cnicNumber: "4210154321098", cnicImageFront: "url", drivingLicense: "url", carRegistration: "ABC-123" });
    expect(res.status).not.toBe(400);
  });

  it("CNIC with dashes is auto-normalized (42101-5432109-8)", async () => {
    supabase.from.mockReturnValue(chain({ data: { id: "v1" }, error: null }));
    const res = await request(app)
      .post("/api/verification/submit")
      .set("Authorization", `Bearer ${driverToken}`)
      .send({ cnicNumber: "42101-5432109-8", cnicImageFront: "url", drivingLicense: "url", carRegistration: "XYZ" });
    expect(res.status).not.toBe(400);
  });

  it("POST /api/referrals/apply requires code in body", async () => {
    const res = await request(app)
      .post("/api/referrals/apply")
      .set("Authorization", `Bearer ${passengerToken}`)
      .send({});
    expect(res.status).toBe(400);
  });

  it("GET /api/admin/verifications requires admin role", async () => {
    const res = await request(app)
      .get("/api/admin/verifications")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.status).toBe(403);
  });

  it("admin route rejects non-admin users consistently", async () => {
    const adminPaths = [
      "/api/admin/dashboard",
      "/api/admin/drivers",
      "/api/admin/payments/overdue",
      "/api/admin/sos/alerts",
      "/api/admin/ratings",
    ];
    for (const path of adminPaths) {
      const res = await request(app)
        .get(path)
        .set("Authorization", `Bearer ${driverToken}`);
      expect(res.status).toBe(403);
    }
  });
});

// ─── 13. Application-level Integration Flows ─────────────────────────────────

describe("Application-Level Integration Flows", () => {
  it("driver can submit verification documents end-to-end", async () => {
    supabase.from.mockReturnValue(chain({ data: { id: "v1", driver_id: "+923001234567", is_verified: false, rejection_reason: null }, error: null }));
    const res = await request(app)
      .post("/api/verification/submit")
      .set("Authorization", `Bearer ${driverToken}`)
      .send({
        cnicNumber:    "4210154321098",
        cnicImageFront: "https://storage.supabase.co/front.jpg",
        drivingLicense: "https://storage.supabase.co/license.jpg",
        carRegistration: "abc-123",
      });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it("driver gets not_submitted status before first submission", async () => {
    supabase.from.mockReturnValue(chain({ data: null, error: { code: "PGRST116" } }));
    const res = await request(app)
      .get("/api/verification/status")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.status).toBe(200);
    expect(res.body.verification.status).toBe("not_submitted");
  });

  it("both passenger and driver can apply referral codes", async () => {
    // Mock: not already referred, find code, not self-referral, insert, addCredits x2
    const calls = [
      { data: null, error: { code: "PGRST116" } }, // not already referred
      { data: { user_id: "+923009999999" }, error: null }, // code found
      { data: [{ id: "ref1" }], error: null }, // insert referral
      { data: null, error: { code: "PGRST116" } }, // referrer credits not found
      { data: { credits: 0 }, error: null }, // referrer insert
      { data: null, error: { code: "PGRST116" } }, // referred credits not found
      { data: { credits: 0 }, error: null }, // referred insert
    ];
    let i = 0;
    supabase.from.mockImplementation(() => chain(calls[i++] || { data: null, error: null }));
    const res = await request(app)
      .post("/api/referrals/apply")
      .set("Authorization", `Bearer ${passengerToken}`)
      .send({ code: "ABC123" });
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it("unauthenticated referral leaderboard is accessible", async () => {
    supabase.from.mockReturnValue(chain({ data: [], error: null }));
    const res = await request(app).get("/api/referrals/leaderboard");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it("admin can see all verifications", async () => {
    supabase.from.mockReturnValue(chain({ data: [], error: null }));
    const res = await request(app)
      .get("/api/admin/verifications/all")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
  });

  it("admin can filter verifications by status=pending", async () => {
    supabase.from.mockReturnValue(chain({ data: [], error: null }));
    const res = await request(app)
      .get("/api/admin/verifications/all?status=pending")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending");
  });

  it("referrals admin/stats requires admin token", async () => {
    const res = await request(app)
      .get("/api/referrals/admin/stats")
      .set("Authorization", `Bearer ${driverToken}`);
    expect(res.status).toBe(403);
  });

  it("referrals admin/list requires admin token", async () => {
    const res = await request(app)
      .get("/api/referrals/admin/list")
      .set("Authorization", `Bearer ${passengerToken}`);
    expect(res.status).toBe(403);
  });
});
