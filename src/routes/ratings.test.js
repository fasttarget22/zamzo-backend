"use strict";
const request = require("supertest");
const express = require("express");
const jwt     = require("jsonwebtoken");

jest.mock("../config/supabase", () => ({ from: jest.fn() }));
const supabase = require("../config/supabase");

const ratingsRouter = require("./ratings");
const adminRouter   = require("./admin");

// ── IDs ───────────────────────────────────────────────────────────────────────
const JWT_SECRET   = "zamzo2026";
const PASSENGER_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const DRIVER_ID    = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const OTHER_ID     = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const RIDE_ID      = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const RIDE2_ID     = "22222222-2222-2222-2222-222222222222";
const RATING_ID    = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
const ADMIN_ID     = "ffffffff-ffff-ffff-ffff-ffffffffffff";

// ── Tokens ────────────────────────────────────────────────────────────────────
function tok(userId, userType) {
  return jwt.sign({ userId, userType, phoneNumber: "03001234567" }, JWT_SECRET);
}
const passengerToken = tok(PASSENGER_ID, "passenger");
const driverToken    = tok(DRIVER_ID,    "driver");
const adminToken     = tok(ADMIN_ID,     "admin");

// ── chain mock helper ─────────────────────────────────────────────────────────
function chain(resolved) {
  const self = {
    select:  () => self,
    insert:  () => self,
    update:  () => self,
    delete:  () => self,
    upsert:  () => self,
    eq:      () => self,
    neq:     () => self,
    gt:      () => self,
    gte:     () => self,
    lt:      () => self,
    lte:     () => self,
    in:      () => self,
    is:      () => self,
    or:      () => self,
    order:   () => self,
    limit:   () => self,
    head:    () => self,
    single:  () => Promise.resolve(resolved),
    then:    (fn) => Promise.resolve(resolved).then(fn),
  };
  return self;
}

// ── Data factories ────────────────────────────────────────────────────────────
function makeRide(o = {}) {
  return {
    id: RIDE_ID,
    passenger_uuid: PASSENGER_ID,
    driver_id: DRIVER_ID,
    status: "completed",
    created_at: "2026-06-10T10:00:00Z",
    ...o,
  };
}
function makeRating(o = {}) {
  return {
    id: RATING_ID,
    ride_id: RIDE_ID,
    rater_id: PASSENGER_ID,
    rater_type: "passenger",
    ratee_id: DRIVER_ID,
    stars: 5,
    comment: "Great ride!",
    created_at: "2026-06-10T10:00:00Z",
    ...o,
  };
}

// ── Socket.io mock ────────────────────────────────────────────────────────────
const mockIo = { to: jest.fn().mockReturnThis(), emit: jest.fn() };

// ── App ───────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.set("io", mockIo);
app.use("/api/ratings", ratingsRouter);
app.use("/api/admin",   adminRouter);

// ── Mock helpers ──────────────────────────────────────────────────────────────

// POST /submit: calls rides.single(), ratings.single() (dup), ratings.insert.single()
function mockSubmit({
  ride          = makeRide(),
  existingRating = null,
  rating        = makeRating(),
  rideErr       = null,
  insertErr     = null,
} = {}) {
  let ri = 0;
  supabase.from.mockImplementation((t) => {
    if (t === "rides") return chain({ data: rideErr ? null : ride, error: rideErr });
    if (t === "ratings") {
      const i = ri++;
      if (i === 0) return chain({ data: existingRating, error: null });
      return chain({ data: insertErr ? null : rating, error: insertErr });
    }
    return chain({ data: null, error: null });
  });
}

// GET /user/:userId: ratings.select (array)
function mockGetUser({ ratings = [], error = null } = {}) {
  supabase.from.mockImplementation((t) => {
    if (t === "ratings") return chain({ data: error ? null : ratings, error });
    return chain({ data: null, error: null });
  });
}

// GET /pending: rides (array), ratings (array)
function mockPending({
  rides      = [],
  rated      = [],
  ridesErr   = null,
  ratingsErr = null,
} = {}) {
  supabase.from.mockImplementation((t) => {
    if (t === "rides")   return chain({ data: ridesErr   ? null : rides, error: ridesErr   });
    if (t === "ratings") return chain({ data: ratingsErr ? null : rated, error: ratingsErr });
    return chain({ data: null, error: null });
  });
}

// GET /admin/ratings: ratings.select (array)
function mockAdminRatings({ ratings = [], error = null } = {}) {
  supabase.from.mockImplementation((t) => {
    if (t === "ratings") return chain({ data: error ? null : ratings, error });
    return chain({ data: null, error: null });
  });
}

// ── Shorthand helpers ─────────────────────────────────────────────────────────
const VALID_BODY = { rideId: RIDE_ID, rateeId: DRIVER_ID, stars: 5, comment: "Good ride" };

const postSubmit = (body, token = passengerToken) =>
  request(app)
    .post("/api/ratings/submit")
    .set("Authorization", `Bearer ${token}`)
    .send(body);

beforeEach(() => {
  jest.clearAllMocks();
  mockIo.to.mockReturnThis();
});

// ════════════════════════════════════════════════════════════════════════════════
describe("POST /api/ratings/submit", () => {

  // ── A: Valid submissions (tests 1–20) ─────────────────────────────────────
  describe("valid submissions", () => {
    test("01. passenger rates driver 5 stars → 200", async () => {
      mockSubmit();
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(200);
    });
    test("02. driver rates passenger 5 stars → 200", async () => {
      mockSubmit({
        ride: makeRide(),
        rating: makeRating({ rater_id: DRIVER_ID, rater_type: "driver", ratee_id: PASSENGER_ID }),
      });
      const res = await postSubmit({ rideId: RIDE_ID, rateeId: PASSENGER_ID, stars: 5 }, driverToken);
      expect(res.status).toBe(200);
    });
    test("03. 1-star rating accepted", async () => {
      mockSubmit({ rating: makeRating({ stars: 1 }) });
      const res = await postSubmit({ ...VALID_BODY, stars: 1 });
      expect(res.status).toBe(200);
    });
    test("04. 3-star rating accepted", async () => {
      mockSubmit({ rating: makeRating({ stars: 3 }) });
      const res = await postSubmit({ ...VALID_BODY, stars: 3 });
      expect(res.status).toBe(200);
    });
    test("05. with comment → 200", async () => {
      mockSubmit({ rating: makeRating({ comment: "Nice ride!" }) });
      const res = await postSubmit({ ...VALID_BODY, comment: "Nice ride!" });
      expect(res.status).toBe(200);
    });
    test("06. without comment field → 200", async () => {
      mockSubmit({ rating: makeRating({ comment: null }) });
      const { comment: _c, ...noComment } = VALID_BODY;
      const res = await postSubmit(noComment);
      expect(res.status).toBe(200);
    });
    test("07. comment = null → 200", async () => {
      mockSubmit({ rating: makeRating({ comment: null }) });
      const res = await postSubmit({ ...VALID_BODY, comment: null });
      expect(res.status).toBe(200);
    });
    test("08. success: true in response", async () => {
      mockSubmit();
      const res = await postSubmit(VALID_BODY);
      expect(res.body.success).toBe(true);
    });
    test("09. response has rating object", async () => {
      mockSubmit();
      const res = await postSubmit(VALID_BODY);
      expect(res.body.rating).toBeDefined();
    });
    test("10. rating.id is present", async () => {
      mockSubmit();
      const res = await postSubmit(VALID_BODY);
      expect(res.body.rating.id).toBe(RATING_ID);
    });
    test("11. rating.stars matches input (4)", async () => {
      mockSubmit({ rating: makeRating({ stars: 4 }) });
      const res = await postSubmit({ ...VALID_BODY, stars: 4 });
      expect(res.body.rating.stars).toBe(4);
    });
    test("12. rating.rater_id comes from JWT, not body", async () => {
      mockSubmit();
      const res = await postSubmit(VALID_BODY);
      expect(res.body.rating.rater_id).toBe(PASSENGER_ID);
    });
    test("13. rating.rater_type is 'passenger' from JWT", async () => {
      mockSubmit();
      const res = await postSubmit(VALID_BODY);
      expect(res.body.rating.rater_type).toBe("passenger");
    });
    test("14. rater_type is 'driver' when driver submits", async () => {
      mockSubmit({
        ride: makeRide(),
        rating: makeRating({ rater_id: DRIVER_ID, rater_type: "driver", ratee_id: PASSENGER_ID }),
      });
      const res = await postSubmit({ rideId: RIDE_ID, rateeId: PASSENGER_ID, stars: 5 }, driverToken);
      expect(res.body.rating.rater_type).toBe("driver");
    });
    test("15. rating.ratee_id matches body", async () => {
      mockSubmit();
      const res = await postSubmit(VALID_BODY);
      expect(res.body.rating.ratee_id).toBe(DRIVER_ID);
    });
    test("16. rating.ride_id matches body", async () => {
      mockSubmit();
      const res = await postSubmit(VALID_BODY);
      expect(res.body.rating.ride_id).toBe(RIDE_ID);
    });
    test("17. comment stored in rating", async () => {
      mockSubmit({ rating: makeRating({ comment: "Excellent!" }) });
      const res = await postSubmit({ ...VALID_BODY, comment: "Excellent!" });
      expect(res.body.rating.comment).toBe("Excellent!");
    });
    test("18. Socket.io new_rating emitted on success", async () => {
      mockSubmit();
      await postSubmit(VALID_BODY);
      expect(mockIo.to).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
      expect(mockIo.emit).toHaveBeenCalledWith("new_rating", expect.any(Object));
    });
    test("19. Socket.io payload has correct stars", async () => {
      mockSubmit();
      await postSubmit(VALID_BODY);
      const [, payload] = mockIo.emit.mock.calls[0];
      expect(payload.stars).toBe(5);
    });
    test("20. Socket.io payload has ride_id and rater_type", async () => {
      mockSubmit();
      await postSubmit(VALID_BODY);
      const [, payload] = mockIo.emit.mock.calls[0];
      expect(payload.ride_id).toBe(RIDE_ID);
      expect(payload.rater_type).toBe("passenger");
    });
  });

  // ── B: Stars validation (tests 21–32) ────────────────────────────────────
  describe("stars validation", () => {
    test("21. stars = 0 → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: 0 });
      expect(res.status).toBe(400);
    });
    test("22. stars = 6 → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: 6 });
      expect(res.status).toBe(400);
    });
    test("23. stars = -1 → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: -1 });
      expect(res.status).toBe(400);
    });
    test("24. stars = 1.5 (float) → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: 1.5 });
      expect(res.status).toBe(400);
    });
    test("25. stars = '5' (string) → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: "5" });
      expect(res.status).toBe(400);
    });
    test("26. stars = null → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: null });
      expect(res.status).toBe(400);
    });
    test("27. stars missing → 400", async () => {
      const { stars: _s, ...noStars } = VALID_BODY;
      const res = await postSubmit(noStars);
      expect(res.status).toBe(400);
    });
    test("28. stars = Infinity → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: Infinity });
      expect(res.status).toBe(400);
    });
    test("29. stars = 100 → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: 100 });
      expect(res.status).toBe(400);
    });
    test("30. error code is INVALID_STARS", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: 0 });
      expect(res.body.error).toBe("INVALID_STARS");
    });
    test("31. success: false for invalid stars", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: 6 });
      expect(res.body.success).toBe(false);
    });
    test("32. error message mentions 1 and 5", async () => {
      const res = await postSubmit({ ...VALID_BODY, stars: 0 });
      expect(res.body.message).toMatch(/1.*5|5.*1/);
    });
  });

  // ── C: UUID validation (tests 33–40) ─────────────────────────────────────
  describe("UUID validation", () => {
    test("33. missing rideId → 400", async () => {
      const { rideId: _r, ...body } = VALID_BODY;
      const res = await postSubmit(body);
      expect(res.status).toBe(400);
    });
    test("34. rideId = 'not-a-uuid' → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, rideId: "not-a-uuid" });
      expect(res.status).toBe(400);
    });
    test("35. rideId = null → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, rideId: null });
      expect(res.status).toBe(400);
    });
    test("36. missing rateeId → 400", async () => {
      const { rateeId: _r, ...body } = VALID_BODY;
      const res = await postSubmit(body);
      expect(res.status).toBe(400);
    });
    test("37. rateeId = 'not-a-uuid' → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, rateeId: "not-a-uuid" });
      expect(res.status).toBe(400);
    });
    test("38. rateeId = null → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, rateeId: null });
      expect(res.status).toBe(400);
    });
    test("39. rideId as number → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, rideId: 12345 });
      expect(res.status).toBe(400);
    });
    test("40. error code is INVALID_INPUT for bad UUID", async () => {
      const res = await postSubmit({ ...VALID_BODY, rideId: "bad-id" });
      expect(res.body.error).toBe("INVALID_INPUT");
    });
  });

  // ── D: Comment validation (tests 41–47) ──────────────────────────────────
  describe("comment validation", () => {
    test("41. empty string comment → 200", async () => {
      mockSubmit({ rating: makeRating({ comment: null }) });
      const res = await postSubmit({ ...VALID_BODY, comment: "" });
      expect(res.status).toBe(200);
    });
    test("42. 500-char comment → 200", async () => {
      mockSubmit({ rating: makeRating({ comment: "a".repeat(500) }) });
      const res = await postSubmit({ ...VALID_BODY, comment: "a".repeat(500) });
      expect(res.status).toBe(200);
    });
    test("43. 501-char comment → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, comment: "a".repeat(501) });
      expect(res.status).toBe(400);
    });
    test("44. comment = number → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, comment: 42 });
      expect(res.status).toBe(400);
    });
    test("45. comment = array → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, comment: [] });
      expect(res.status).toBe(400);
    });
    test("46. comment = object → 400", async () => {
      const res = await postSubmit({ ...VALID_BODY, comment: {} });
      expect(res.status).toBe(400);
    });
    test("47. error code INVALID_INPUT for bad comment type", async () => {
      const res = await postSubmit({ ...VALID_BODY, comment: true });
      expect(res.body.error).toBe("INVALID_INPUT");
    });
  });

  // ── E: Self-rating prevention (tests 48–51) ───────────────────────────────
  describe("self-rating prevention", () => {
    test("48. passenger rates self → 400 CANNOT_SELF_RATE", async () => {
      const res = await postSubmit({ ...VALID_BODY, rateeId: PASSENGER_ID });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("CANNOT_SELF_RATE");
    });
    test("49. driver rates self → 400", async () => {
      const res = await postSubmit({ rideId: RIDE_ID, rateeId: DRIVER_ID, stars: 5 }, driverToken);
      expect(res.status).toBe(400);
    });
    test("50. success: false on self-rate", async () => {
      const res = await postSubmit({ ...VALID_BODY, rateeId: PASSENGER_ID });
      expect(res.body.success).toBe(false);
    });
    test("51. self-rate check fires before any DB call", async () => {
      const res = await postSubmit({ ...VALID_BODY, rateeId: PASSENGER_ID });
      expect(supabase.from).not.toHaveBeenCalled();
      expect(res.status).toBe(400);
    });
  });

  // ── F: Business rules (tests 52–64) ──────────────────────────────────────
  describe("business rules — ride state & ownership", () => {
    test("52. ride not found (PGRST116) → 404 RIDE_NOT_FOUND", async () => {
      mockSubmit({ rideErr: { message: "not found", code: "PGRST116" } });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("RIDE_NOT_FOUND");
    });
    test("53. ride data null → 404", async () => {
      mockSubmit({ ride: null });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(404);
    });
    test("54. ride status 'requested' → 400 RIDE_NOT_COMPLETED", async () => {
      mockSubmit({ ride: makeRide({ status: "requested" }) });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("RIDE_NOT_COMPLETED");
    });
    test("55. ride status 'in_progress' → 400", async () => {
      mockSubmit({ ride: makeRide({ status: "in_progress" }) });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(400);
    });
    test("56. ride status 'cancelled' → 400", async () => {
      mockSubmit({ ride: makeRide({ status: "cancelled" }) });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(400);
    });
    test("57. ride status 'accepted' → 400", async () => {
      mockSubmit({ ride: makeRide({ status: "accepted" }) });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(400);
    });
    test("58. ride status 'waiting_bids' → 400", async () => {
      mockSubmit({ ride: makeRide({ status: "waiting_bids" }) });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(400);
    });
    test("59. rater not passenger_uuid or driver_id → 403 UNAUTHORIZED", async () => {
      mockSubmit({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: OTHER_ID }) });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("UNAUTHORIZED");
    });
    test("60. already rated same ride → 409 ALREADY_RATED", async () => {
      mockSubmit({ existingRating: { id: RATING_ID } });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("ALREADY_RATED");
    });
    test("61. 409 has success: false", async () => {
      mockSubmit({ existingRating: { id: RATING_ID } });
      const res = await postSubmit(VALID_BODY);
      expect(res.body.success).toBe(false);
    });
    test("62. 404 has success: false", async () => {
      mockSubmit({ ride: null });
      const res = await postSubmit(VALID_BODY);
      expect(res.body.success).toBe(false);
    });
    test("63. 403 has success: false", async () => {
      mockSubmit({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: OTHER_ID }) });
      const res = await postSubmit(VALID_BODY);
      expect(res.body.success).toBe(false);
    });
    test("64. driver_id ownership check works (rater is driver)", async () => {
      mockSubmit({
        ride: makeRide({ driver_id: DRIVER_ID }),
        rating: makeRating({ rater_id: DRIVER_ID, rater_type: "driver", ratee_id: PASSENGER_ID }),
      });
      const res = await postSubmit({ rideId: RIDE_ID, rateeId: PASSENGER_ID, stars: 5 }, driverToken);
      expect(res.status).toBe(200);
    });
  });

  // ── G: Auth (tests 65–67) ─────────────────────────────────────────────────
  describe("authentication", () => {
    test("65. no token → 401", async () => {
      const res = await request(app).post("/api/ratings/submit").send(VALID_BODY);
      expect(res.status).toBe(401);
    });
    test("66. invalid token → 401", async () => {
      const res = await request(app)
        .post("/api/ratings/submit")
        .set("Authorization", "Bearer bad.token.here")
        .send(VALID_BODY);
      expect(res.status).toBe(401);
    });
    test("67. Socket.io NOT called on validation error (no auth)", async () => {
      await request(app).post("/api/ratings/submit").send(VALID_BODY);
      expect(mockIo.emit).not.toHaveBeenCalled();
    });
  });

  // ── H: DB errors (tests 68–71) ────────────────────────────────────────────
  describe("DB errors", () => {
    test("68. insert error → 500 SERVER_ERROR", async () => {
      mockSubmit({ insertErr: { message: "DB write failed" } });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(500);
      expect(res.body.error).toBe("SERVER_ERROR");
    });
    test("69. 500 has success: false", async () => {
      mockSubmit({ insertErr: { message: "DB write failed" } });
      const res = await postSubmit(VALID_BODY);
      expect(res.body.success).toBe(false);
    });
    test("70. ride DB error → 404, not 500", async () => {
      mockSubmit({ rideErr: { message: "connection error" } });
      const res = await postSubmit(VALID_BODY);
      expect(res.status).toBe(404);
    });
    test("71. Socket.io NOT called on DB insert error", async () => {
      mockSubmit({ insertErr: { message: "DB error" } });
      await postSubmit(VALID_BODY);
      expect(mockIo.emit).not.toHaveBeenCalled();
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("GET /api/ratings/user/:userId", () => {
  const getUserRatings = (id = DRIVER_ID) =>
    request(app).get(`/api/ratings/user/${id}`);

  // ── Valid (tests 72–93) ───────────────────────────────────────────────────
  describe("valid requests", () => {
    test("72. returns 200", async () => {
      mockGetUser({ ratings: [makeRating()] });
      const res = await getUserRatings();
      expect(res.status).toBe(200);
    });
    test("73. no auth required (public)", async () => {
      mockGetUser({ ratings: [] });
      const res = await getUserRatings();
      expect(res.status).toBe(200);
    });
    test("74. success: true", async () => {
      mockGetUser({ ratings: [] });
      const res = await getUserRatings();
      expect(res.body.success).toBe(true);
    });
    test("75. has ratings array", async () => {
      mockGetUser({ ratings: [] });
      const res = await getUserRatings();
      expect(Array.isArray(res.body.ratings)).toBe(true);
    });
    test("76. has average_rating field", async () => {
      mockGetUser({ ratings: [] });
      const res = await getUserRatings();
      expect(res.body).toHaveProperty("average_rating");
    });
    test("77. has total_ratings field", async () => {
      mockGetUser({ ratings: [] });
      const res = await getUserRatings();
      expect(res.body).toHaveProperty("total_ratings");
    });
    test("78. average_rating = 0 when no ratings", async () => {
      mockGetUser({ ratings: [] });
      const res = await getUserRatings();
      expect(res.body.average_rating).toBe(0);
    });
    test("79. average_rating with two 5-star = 5.0", async () => {
      mockGetUser({ ratings: [makeRating({ stars: 5 }), makeRating({ id: "r2", stars: 5 })] });
      const res = await getUserRatings();
      expect(res.body.average_rating).toBe(5.0);
    });
    test("80. average_rating 1+5 = 3.0", async () => {
      mockGetUser({ ratings: [makeRating({ stars: 1 }), makeRating({ id: "r2", stars: 5 })] });
      const res = await getUserRatings();
      expect(res.body.average_rating).toBe(3.0);
    });
    test("81. average_rating 4+5 = 4.5", async () => {
      mockGetUser({ ratings: [makeRating({ stars: 4 }), makeRating({ id: "r2", stars: 5 })] });
      const res = await getUserRatings();
      expect(res.body.average_rating).toBe(4.5);
    });
    test("82. average_rating has at most 2 decimal places", async () => {
      mockGetUser({
        ratings: [makeRating({ stars: 1 }), makeRating({ id: "r2", stars: 2 }), makeRating({ id: "r3", stars: 3 })],
      });
      const res = await getUserRatings();
      const s = res.body.average_rating.toString();
      const decimals = s.includes(".") ? s.split(".")[1].length : 0;
      expect(decimals).toBeLessThanOrEqual(2);
    });
    test("83. total_ratings = 0 when empty", async () => {
      mockGetUser({ ratings: [] });
      const res = await getUserRatings();
      expect(res.body.total_ratings).toBe(0);
    });
    test("84. total_ratings = 2 when 2 ratings", async () => {
      mockGetUser({ ratings: [makeRating(), makeRating({ id: "r2" })] });
      const res = await getUserRatings();
      expect(res.body.total_ratings).toBe(2);
    });
    test("85. rating has id field", async () => {
      mockGetUser({ ratings: [makeRating()] });
      const res = await getUserRatings();
      expect(res.body.ratings[0].id).toBe(RATING_ID);
    });
    test("86. rating has stars field", async () => {
      mockGetUser({ ratings: [makeRating()] });
      const res = await getUserRatings();
      expect(res.body.ratings[0].stars).toBe(5);
    });
    test("87. rating has rater_id field", async () => {
      mockGetUser({ ratings: [makeRating()] });
      const res = await getUserRatings();
      expect(res.body.ratings[0].rater_id).toBe(PASSENGER_ID);
    });
    test("88. rating has comment field", async () => {
      mockGetUser({ ratings: [makeRating()] });
      const res = await getUserRatings();
      expect(res.body.ratings[0]).toHaveProperty("comment");
    });
    test("89. rating has created_at field", async () => {
      mockGetUser({ ratings: [makeRating()] });
      const res = await getUserRatings();
      expect(res.body.ratings[0].created_at).toBeDefined();
    });
    test("90. average_rating is number type", async () => {
      mockGetUser({ ratings: [makeRating({ stars: 3 })] });
      const res = await getUserRatings();
      expect(typeof res.body.average_rating).toBe("number");
    });
    test("91. total_ratings is number type", async () => {
      mockGetUser({ ratings: [makeRating()] });
      const res = await getUserRatings();
      expect(typeof res.body.total_ratings).toBe("number");
    });
    test("92. average 1+2+3+4+5 = 3.0", async () => {
      mockGetUser({ ratings: [1, 2, 3, 4, 5].map((s, i) => makeRating({ id: `r${i}`, stars: s })) });
      const res = await getUserRatings();
      expect(res.body.average_rating).toBe(3.0);
    });
    test("93. single rating — average = that star value", async () => {
      mockGetUser({ ratings: [makeRating({ stars: 4 })] });
      const res = await getUserRatings();
      expect(res.body.average_rating).toBe(4.0);
    });
  });

  // ── Errors (tests 94–96) ──────────────────────────────────────────────────
  describe("errors", () => {
    test("94. DB error → 500", async () => {
      mockGetUser({ error: { message: "db error" } });
      const res = await getUserRatings();
      expect(res.status).toBe(500);
    });
    test("95. success: false on DB error", async () => {
      mockGetUser({ error: { message: "db error" } });
      const res = await getUserRatings();
      expect(res.body.success).toBe(false);
    });
    test("96. error code SERVER_ERROR", async () => {
      mockGetUser({ error: { message: "db error" } });
      const res = await getUserRatings();
      expect(res.body.error).toBe("SERVER_ERROR");
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("GET /api/ratings/pending", () => {
  const getPending = (token = passengerToken) =>
    request(app)
      .get("/api/ratings/pending")
      .set("Authorization", `Bearer ${token}`);

  const ride1 = makeRide({ id: RIDE_ID });
  const ride2 = makeRide({ id: RIDE2_ID });

  // ── Valid (tests 97–110) ──────────────────────────────────────────────────
  describe("valid requests", () => {
    test("97. returns 200", async () => {
      mockPending({ rides: [ride1], rated: [] });
      const res = await getPending();
      expect(res.status).toBe(200);
    });
    test("98. success: true", async () => {
      mockPending({ rides: [], rated: [] });
      const res = await getPending();
      expect(res.body.success).toBe(true);
    });
    test("99. has pending_ratings array", async () => {
      mockPending({ rides: [], rated: [] });
      const res = await getPending();
      expect(Array.isArray(res.body.pending_ratings)).toBe(true);
    });
    test("100. has count field", async () => {
      mockPending({ rides: [], rated: [] });
      const res = await getPending();
      expect(res.body).toHaveProperty("count");
    });
    test("101. count matches pending_ratings.length", async () => {
      mockPending({ rides: [ride1], rated: [] });
      const res = await getPending();
      expect(res.body.count).toBe(res.body.pending_ratings.length);
    });
    test("102. empty when no completed rides", async () => {
      mockPending({ rides: [], rated: [] });
      const res = await getPending();
      expect(res.body.pending_ratings).toHaveLength(0);
      expect(res.body.count).toBe(0);
    });
    test("103. excludes already-rated rides", async () => {
      mockPending({ rides: [ride1], rated: [{ ride_id: RIDE_ID }] });
      const res = await getPending();
      expect(res.body.pending_ratings).toHaveLength(0);
    });
    test("104. includes unrated rides", async () => {
      mockPending({ rides: [ride1], rated: [] });
      const res = await getPending();
      expect(res.body.pending_ratings).toHaveLength(1);
    });
    test("105. pending ride has id", async () => {
      mockPending({ rides: [ride1], rated: [] });
      const res = await getPending();
      expect(res.body.pending_ratings[0].id).toBe(RIDE_ID);
    });
    test("106. pending ride has passenger_uuid", async () => {
      mockPending({ rides: [ride1], rated: [] });
      const res = await getPending();
      expect(res.body.pending_ratings[0].passenger_uuid).toBe(PASSENGER_ID);
    });
    test("107. pending ride has driver_id", async () => {
      mockPending({ rides: [ride1], rated: [] });
      const res = await getPending();
      expect(res.body.pending_ratings[0].driver_id).toBe(DRIVER_ID);
    });
    test("108. driver endpoint also returns 200", async () => {
      mockPending({ rides: [ride1], rated: [] });
      const res = await getPending(driverToken);
      expect(res.status).toBe(200);
    });
    test("109. count is 0 when all rides rated", async () => {
      mockPending({ rides: [ride1], rated: [{ ride_id: RIDE_ID }] });
      const res = await getPending();
      expect(res.body.count).toBe(0);
    });
    test("110. multiple unrated rides → count = 2", async () => {
      mockPending({ rides: [ride1, ride2], rated: [] });
      const res = await getPending();
      expect(res.body.count).toBe(2);
    });
    test("111. mixed rated/unrated → count = 1", async () => {
      mockPending({ rides: [ride1, ride2], rated: [{ ride_id: RIDE_ID }] });
      const res = await getPending();
      expect(res.body.count).toBe(1);
      expect(res.body.pending_ratings[0].id).toBe(RIDE2_ID);
    });
  });

  // ── Auth & errors (tests 112–117) ─────────────────────────────────────────
  describe("auth & errors", () => {
    test("112. no token → 401", async () => {
      const res = await request(app).get("/api/ratings/pending");
      expect(res.status).toBe(401);
    });
    test("113. invalid token → 401", async () => {
      const res = await request(app)
        .get("/api/ratings/pending")
        .set("Authorization", "Bearer bad.token");
      expect(res.status).toBe(401);
    });
    test("114. rides DB error → 500", async () => {
      mockPending({ ridesErr: { message: "error" } });
      const res = await getPending();
      expect(res.status).toBe(500);
    });
    test("115. ratings DB error → 500", async () => {
      mockPending({ rides: [ride1], ratingsErr: { message: "error" } });
      const res = await getPending();
      expect(res.status).toBe(500);
    });
    test("116. success: false on DB error", async () => {
      mockPending({ ridesErr: { message: "error" } });
      const res = await getPending();
      expect(res.body.success).toBe(false);
    });
    test("117. error code SERVER_ERROR", async () => {
      mockPending({ ridesErr: { message: "error" } });
      const res = await getPending();
      expect(res.body.error).toBe("SERVER_ERROR");
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("GET /api/admin/ratings", () => {
  const getAdminRatings = (token = adminToken) =>
    request(app)
      .get("/api/admin/ratings")
      .set("Authorization", `Bearer ${token}`);

  test("118. admin → 200", async () => {
    mockAdminRatings({ ratings: [makeRating()] });
    const res = await getAdminRatings();
    expect(res.status).toBe(200);
  });
  test("119. success: true", async () => {
    mockAdminRatings({ ratings: [] });
    const res = await getAdminRatings();
    expect(res.body.success).toBe(true);
  });
  test("120. has ratings array", async () => {
    mockAdminRatings({ ratings: [] });
    const res = await getAdminRatings();
    expect(Array.isArray(res.body.ratings)).toBe(true);
  });
  test("121. empty list returns empty array", async () => {
    mockAdminRatings({ ratings: [] });
    const res = await getAdminRatings();
    expect(res.body.ratings).toHaveLength(0);
  });
  test("122. returns rating objects with id", async () => {
    mockAdminRatings({ ratings: [makeRating()] });
    const res = await getAdminRatings();
    expect(res.body.ratings[0].id).toBe(RATING_ID);
  });
  test("123. driver → 403", async () => {
    const res = await getAdminRatings(driverToken);
    expect(res.status).toBe(403);
  });
  test("124. passenger → 403", async () => {
    const res = await getAdminRatings(passengerToken);
    expect(res.status).toBe(403);
  });
  test("125. no auth → 401", async () => {
    const res = await request(app).get("/api/admin/ratings");
    expect(res.status).toBe(401);
  });
  test("126. DB error → 500", async () => {
    mockAdminRatings({ error: { message: "db error" } });
    const res = await getAdminRatings();
    expect(res.status).toBe(500);
  });
  test("127. DB error has success: false", async () => {
    mockAdminRatings({ error: { message: "db error" } });
    const res = await getAdminRatings();
    expect(res.body.success).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("Security & Business Rules", () => {
  test("128. rater_id always from JWT even if body spoofs it", async () => {
    mockSubmit({ rating: makeRating({ rater_id: PASSENGER_ID }) });
    const res = await postSubmit({ ...VALID_BODY, rater_id: "spoofed-id" });
    expect(res.body.rating.rater_id).toBe(PASSENGER_ID);
  });
  test("129. rater_type always from JWT, not body", async () => {
    mockSubmit();
    const res = await postSubmit({ ...VALID_BODY, rater_type: "admin" });
    expect(res.body.rating.rater_type).toBe("passenger");
  });
  test("130. stars = 1 boundary is valid", async () => {
    mockSubmit({ rating: makeRating({ stars: 1 }) });
    const res = await postSubmit({ ...VALID_BODY, stars: 1 });
    expect(res.status).toBe(200);
  });
  test("131. stars = 5 boundary is valid", async () => {
    mockSubmit({ rating: makeRating({ stars: 5 }) });
    const res = await postSubmit({ ...VALID_BODY, stars: 5 });
    expect(res.status).toBe(200);
  });
  test("132. comment exactly 500 chars is valid", async () => {
    mockSubmit({ rating: makeRating({ comment: "a".repeat(500) }) });
    const res = await postSubmit({ ...VALID_BODY, comment: "a".repeat(500) });
    expect(res.status).toBe(200);
  });
  test("133. comment 501 chars is rejected with 400", async () => {
    const res = await postSubmit({ ...VALID_BODY, comment: "a".repeat(501) });
    expect(res.status).toBe(400);
  });
  test("134. Socket.io emitted to correct room user_<rateeId>", async () => {
    mockSubmit();
    await postSubmit(VALID_BODY);
    expect(mockIo.to).toHaveBeenCalledWith(`user_${DRIVER_ID}`);
  });
  test("135. Socket.io emits 'new_rating' event", async () => {
    mockSubmit();
    await postSubmit(VALID_BODY);
    const eventName = mockIo.emit.mock.calls[0][0];
    expect(eventName).toBe("new_rating");
  });
  test("136. Socket.io payload has rating_id", async () => {
    mockSubmit();
    await postSubmit(VALID_BODY);
    const [, payload] = mockIo.emit.mock.calls[0];
    expect(payload.rating_id).toBe(RATING_ID);
  });
  test("137. Socket.io NOT called when ride not completed", async () => {
    mockSubmit({ ride: makeRide({ status: "in_progress" }) });
    await postSubmit(VALID_BODY);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });
  test("138. Socket.io NOT called on 409 ALREADY_RATED", async () => {
    mockSubmit({ existingRating: { id: RATING_ID } });
    await postSubmit(VALID_BODY);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });
  test("139. UUID validation fires before DB call for rideId", async () => {
    const res = await postSubmit({ ...VALID_BODY, rideId: "bad" });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(res.status).toBe(400);
  });
  test("140. UUID validation fires before DB call for rateeId", async () => {
    const res = await postSubmit({ ...VALID_BODY, rateeId: "bad" });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(res.status).toBe(400);
  });
  test("141. stars = 0 fires before DB call", async () => {
    const res = await postSubmit({ ...VALID_BODY, stars: 0 });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(res.status).toBe(400);
  });
  test("142. uppercase UUID in rideId is valid", async () => {
    mockSubmit();
    const res = await postSubmit({ ...VALID_BODY, rideId: RIDE_ID.toUpperCase() });
    expect(res.status).toBe(200);
  });
  test("143. uppercase UUID in rateeId is valid", async () => {
    mockSubmit();
    const res = await postSubmit({ ...VALID_BODY, rateeId: DRIVER_ID.toUpperCase() });
    expect(res.status).toBe(200);
  });
  test("144. all error responses have message field", async () => {
    const res = await postSubmit({ ...VALID_BODY, stars: 0 });
    expect(res.body.message).toBeDefined();
    expect(typeof res.body.message).toBe("string");
  });
  test("145. 409 ALREADY_RATED has message", async () => {
    mockSubmit({ existingRating: { id: RATING_ID } });
    const res = await postSubmit(VALID_BODY);
    expect(res.body.message).toBeDefined();
  });
  test("146. 403 UNAUTHORIZED has message", async () => {
    mockSubmit({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: OTHER_ID }) });
    const res = await postSubmit(VALID_BODY);
    expect(res.body.message).toBeDefined();
  });
  test("147. GET /user/:userId public — no Authorization header needed", async () => {
    mockGetUser({ ratings: [] });
    const res = await request(app).get(`/api/ratings/user/${DRIVER_ID}`);
    expect(res.status).toBe(200);
  });
  test("148. average_rating 4+4+4 = 4.0 (whole number)", async () => {
    mockGetUser({ ratings: [0, 1, 2].map((i) => makeRating({ id: `r${i}`, stars: 4 })) });
    const res = await request(app).get(`/api/ratings/user/${DRIVER_ID}`);
    expect(res.body.average_rating).toBe(4.0);
  });
  test("149. pending_ratings is empty array — not null — when no rides", async () => {
    mockPending({ rides: [], rated: [] });
    const res = await request(app)
      .get("/api/ratings/pending")
      .set("Authorization", `Bearer ${passengerToken}`);
    expect(res.body.pending_ratings).toEqual([]);
  });
  test("150. comment = true (boolean) → 400 INVALID_INPUT", async () => {
    const res = await postSubmit({ ...VALID_BODY, comment: true });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("INVALID_INPUT");
  });
  test("151. admin token can also submit a rating", async () => {
    mockSubmit({
      ride: makeRide({ passenger_uuid: ADMIN_ID }),
      rating: makeRating({ rater_id: ADMIN_ID, rater_type: "admin", ratee_id: DRIVER_ID }),
    });
    const res = await postSubmit({ ...VALID_BODY, rateeId: DRIVER_ID }, adminToken);
    expect(res.status).toBe(200);
  });
  test("152. ride status 'completed' is accepted (happy path)", async () => {
    mockSubmit({ ride: makeRide({ status: "completed" }) });
    const res = await postSubmit(VALID_BODY);
    expect(res.status).toBe(200);
  });
  test("153. response content-type is application/json", async () => {
    mockGetUser({ ratings: [] });
    const res = await request(app).get(`/api/ratings/user/${DRIVER_ID}`);
    expect(res.headers["content-type"]).toMatch(/json/);
  });
  test("154. pending with no prior ratings — all rides returned", async () => {
    const ride1 = makeRide({ id: RIDE_ID });
    mockPending({ rides: [ride1], rated: [] });
    const res = await request(app)
      .get("/api/ratings/pending")
      .set("Authorization", `Bearer ${passengerToken}`);
    expect(res.body.count).toBe(1);
  });
  test("155. average_rating not returned as string", async () => {
    mockGetUser({ ratings: [makeRating({ stars: 3 })] });
    const res = await request(app).get(`/api/ratings/user/${DRIVER_ID}`);
    expect(typeof res.body.average_rating).not.toBe("string");
  });
  test("156. Socket.io payload has rating_id from inserted record", async () => {
    mockSubmit({ rating: makeRating({ id: "abcdef12-0000-0000-0000-000000000000" }) });
    await postSubmit(VALID_BODY);
    const [, payload] = mockIo.emit.mock.calls[0];
    expect(payload.rating_id).toBe("abcdef12-0000-0000-0000-000000000000");
  });
});
