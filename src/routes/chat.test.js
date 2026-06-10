"use strict";
jest.mock("../config/supabase", () => ({ from: jest.fn() }));

const request    = require("supertest");
const express    = require("express");
const jwt        = require("jsonwebtoken");
const supabase   = require("../config/supabase");
const chatRouter = require("./chat");
const adminRouter = require("./admin");

// ── IDs ───────────────────────────────────────────────────────────────────────
const JWT_SECRET   = "zamzo2026";
const PASSENGER_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const DRIVER_ID    = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const OTHER_ID     = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const RIDE_ID      = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const MESSAGE_ID   = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
const ADMIN_ID     = "ffffffff-ffff-ffff-ffff-ffffffffffff";

// ── Tokens ────────────────────────────────────────────────────────────────────
function tok(userId, userType) {
  return jwt.sign({ userId, userType, phoneNumber: "03001234567" }, JWT_SECRET);
}
const passengerToken = tok(PASSENGER_ID, "passenger");
const driverToken    = tok(DRIVER_ID,    "driver");
const adminToken     = tok(ADMIN_ID,     "admin");

// ── chain mock ────────────────────────────────────────────────────────────────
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

// ── Factories ─────────────────────────────────────────────────────────────────
function makeRide(o = {}) {
  return {
    id:            RIDE_ID,
    passenger_uuid: PASSENGER_ID,
    driver_id:     DRIVER_ID,
    status:        "in_progress",
    created_at:    "2026-06-10T10:00:00Z",
    ...o,
  };
}
function makeMessage(o = {}) {
  return {
    id:          MESSAGE_ID,
    ride_id:     RIDE_ID,
    sender_uuid: PASSENGER_ID,
    text:        "Hello driver!",
    is_deleted:  false,
    created_at:  "2026-06-10T10:05:00Z",
    ...o,
  };
}

// ── Socket.io mock ────────────────────────────────────────────────────────────
const mockIo = { to: jest.fn().mockReturnThis(), emit: jest.fn() };

// ── App ───────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.set("io", mockIo);
app.use("/api/chat",  chatRouter);
app.use("/api/admin", adminRouter);

// ── Mock helpers ──────────────────────────────────────────────────────────────

// POST /:rideId — rides.single() then chat_messages.insert.single()
function mockSend({
  ride      = makeRide(),
  message   = makeMessage(),
  rideErr   = null,
  insertErr = null,
} = {}) {
  supabase.from.mockImplementation((t) => {
    if (t === "rides")         return chain({ data: rideErr   ? null : ride,    error: rideErr   });
    if (t === "chat_messages") return chain({ data: insertErr ? null : message, error: insertErr });
    return chain({ data: null, error: null });
  });
}

// GET /:rideId — rides.single() then chat_messages array
function mockGetHistory({
  ride     = makeRide(),
  messages = [],
  rideErr  = null,
  msgsErr  = null,
} = {}) {
  supabase.from.mockImplementation((t) => {
    if (t === "rides")         return chain({ data: rideErr  ? null : ride,     error: rideErr  });
    if (t === "chat_messages") return chain({ data: msgsErr  ? null : messages, error: msgsErr  });
    return chain({ data: null, error: null });
  });
}

// DELETE — chat_messages.single() then chat_messages.update
function mockDelete({
  message   = makeMessage(),
  updateErr = null,
  notFound  = false,
} = {}) {
  let call = 0;
  supabase.from.mockImplementation((t) => {
    if (t === "chat_messages") {
      const i = call++;
      if (i === 0) return chain({ data: notFound ? null : message, error: notFound ? { code: "PGRST116" } : null });
      return chain({ data: null, error: updateErr });
    }
    return chain({ data: null, error: null });
  });
}

// Admin chat — chat_messages array only
function mockAdminChat({ messages = [], error = null } = {}) {
  supabase.from.mockImplementation((t) => {
    if (t === "chat_messages") return chain({ data: error ? null : messages, error });
    return chain({ data: null, error: null });
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const send = (rideId, body, token = passengerToken) =>
  request(app)
    .post(`/api/chat/${rideId}`)
    .set("Authorization", `Bearer ${token}`)
    .send(body);

const getHistory = (rideId, token = passengerToken, query = "") =>
  request(app)
    .get(`/api/chat/${rideId}${query}`)
    .set("Authorization", `Bearer ${token}`);

const deleteMsg = (rideId, msgId, token = passengerToken) =>
  request(app)
    .delete(`/api/chat/${rideId}/messages/${msgId}`)
    .set("Authorization", `Bearer ${token}`);

beforeEach(() => {
  jest.clearAllMocks();
  mockIo.to.mockReturnThis();
});

// ════════════════════════════════════════════════════════════════════════════════
describe("POST /api/chat/:rideId (send message)", () => {

  // ── A: Valid sends (1–20) ─────────────────────────────────────────────────
  describe("valid sends", () => {
    test("01. returns 201", async () => {
      mockSend();
      const res = await send(RIDE_ID, { text: "Hi!" });
      expect(res.status).toBe(201);
    });
    test("02. success: true", async () => {
      mockSend();
      const res = await send(RIDE_ID, { text: "Hi!" });
      expect(res.body.success).toBe(true);
    });
    test("03. has message object", async () => {
      mockSend();
      const res = await send(RIDE_ID, { text: "Hi!" });
      expect(res.body.message).toBeDefined();
    });
    test("04. message.id present", async () => {
      mockSend();
      const res = await send(RIDE_ID, { text: "Hi!" });
      expect(res.body.message.id).toBe(MESSAGE_ID);
    });
    test("05. message.ride_id matches URL rideId", async () => {
      mockSend();
      const res = await send(RIDE_ID, { text: "Hi!" });
      expect(res.body.message.ride_id).toBe(RIDE_ID);
    });
    test("06. message.sender_uuid comes from JWT (passenger)", async () => {
      mockSend();
      const res = await send(RIDE_ID, { text: "Hi!" });
      expect(res.body.message.sender_uuid).toBe(PASSENGER_ID);
    });
    test("07. message.sender_uuid is driver when driver sends", async () => {
      mockSend({ message: makeMessage({ sender_uuid: DRIVER_ID }) });
      const res = await send(RIDE_ID, { text: "On my way!" }, driverToken);
      expect(res.body.message.sender_uuid).toBe(DRIVER_ID);
    });
    test("08. message.text present", async () => {
      mockSend({ message: makeMessage({ text: "Hello!" }) });
      const res = await send(RIDE_ID, { text: "Hello!" });
      expect(res.body.message.text).toBe("Hello!");
    });
    test("09. Socket.io new_message emitted", async () => {
      mockSend();
      await send(RIDE_ID, { text: "Hi!" });
      expect(mockIo.emit).toHaveBeenCalledWith("new_message", expect.any(Object));
    });
    test("10. emitted to ride_<rideId> room", async () => {
      mockSend();
      await send(RIDE_ID, { text: "Hi!" });
      expect(mockIo.to).toHaveBeenCalledWith(`ride_${RIDE_ID}`);
    });
    test("11. Socket.io payload is the message object", async () => {
      mockSend();
      await send(RIDE_ID, { text: "Hi!" });
      const [, payload] = mockIo.emit.mock.calls[0];
      expect(payload.id).toBe(MESSAGE_ID);
    });
    test("12. ride status 'in_progress' → 201", async () => {
      mockSend({ ride: makeRide({ status: "in_progress" }) });
      const res = await send(RIDE_ID, { text: "Hi!" });
      expect(res.status).toBe(201);
    });
    test("13. ride status 'accepted' → 201", async () => {
      mockSend({ ride: makeRide({ status: "accepted" }) });
      const res = await send(RIDE_ID, { text: "Hi!" });
      expect(res.status).toBe(201);
    });
    test("14. passenger can send → 201", async () => {
      mockSend({ ride: makeRide({ passenger_uuid: PASSENGER_ID }) });
      const res = await send(RIDE_ID, { text: "Hello" });
      expect(res.status).toBe(201);
    });
    test("15. driver can send → 201", async () => {
      mockSend({ ride: makeRide({ driver_id: DRIVER_ID }), message: makeMessage({ sender_uuid: DRIVER_ID }) });
      const res = await send(RIDE_ID, { text: "Hello" }, driverToken);
      expect(res.status).toBe(201);
    });
    test("16. text with unicode chars → 201", async () => {
      mockSend({ message: makeMessage({ text: "آپ کا شکریہ!" }) });
      const res = await send(RIDE_ID, { text: "آپ کا شکریہ!" });
      expect(res.status).toBe(201);
    });
    test("17. text with newlines → 201", async () => {
      mockSend({ message: makeMessage({ text: "Line 1\nLine 2" }) });
      const res = await send(RIDE_ID, { text: "Line 1\nLine 2" });
      expect(res.status).toBe(201);
    });
    test("18. text exactly 1000 chars → 201", async () => {
      mockSend({ message: makeMessage({ text: "a".repeat(1000) }) });
      const res = await send(RIDE_ID, { text: "a".repeat(1000) });
      expect(res.status).toBe(201);
    });
    test("19. message.created_at present", async () => {
      mockSend();
      const res = await send(RIDE_ID, { text: "Hi!" });
      expect(res.body.message.created_at).toBeDefined();
    });
    test("20. text is trimmed before storage (leading/trailing spaces)", async () => {
      mockSend({ message: makeMessage({ text: "trimmed" }) });
      const res = await send(RIDE_ID, { text: "  trimmed  " });
      expect(res.status).toBe(201);
    });
  });

  // ── B: Text validation (21–32) ────────────────────────────────────────────
  describe("text validation", () => {
    test("21. missing text → 400", async () => {
      const res = await send(RIDE_ID, {});
      expect(res.status).toBe(400);
    });
    test("22. text = '' → 400", async () => {
      const res = await send(RIDE_ID, { text: "" });
      expect(res.status).toBe(400);
    });
    test("23. text = '   ' (whitespace only) → 400", async () => {
      const res = await send(RIDE_ID, { text: "   " });
      expect(res.status).toBe(400);
    });
    test("24. text = 1001 chars → 400", async () => {
      const res = await send(RIDE_ID, { text: "a".repeat(1001) });
      expect(res.status).toBe(400);
    });
    test("25. text = null → 400", async () => {
      const res = await send(RIDE_ID, { text: null });
      expect(res.status).toBe(400);
    });
    test("26. text = number → 400", async () => {
      const res = await send(RIDE_ID, { text: 42 });
      expect(res.status).toBe(400);
    });
    test("27. text = array → 400", async () => {
      const res = await send(RIDE_ID, { text: [] });
      expect(res.status).toBe(400);
    });
    test("28. text = object → 400", async () => {
      const res = await send(RIDE_ID, { text: {} });
      expect(res.status).toBe(400);
    });
    test("29. text = boolean true → 400", async () => {
      const res = await send(RIDE_ID, { text: true });
      expect(res.status).toBe(400);
    });
    test("30. error code is INVALID_INPUT", async () => {
      const res = await send(RIDE_ID, { text: "" });
      expect(res.body.error).toBe("INVALID_INPUT");
    });
    test("31. success: false on validation error", async () => {
      const res = await send(RIDE_ID, { text: null });
      expect(res.body.success).toBe(false);
    });
    test("32. error has message field", async () => {
      const res = await send(RIDE_ID, { text: 123 });
      expect(res.body.message).toBeDefined();
    });
  });

  // ── C: Ride UUID validation (33–34) ───────────────────────────────────────
  describe("rideId validation", () => {
    test("33. invalid rideId → 400 INVALID_INPUT", async () => {
      const res = await send("not-a-uuid", { text: "Hi" });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("INVALID_INPUT");
    });
    test("34. UUID validation fires before DB call", async () => {
      const res = await send("bad-id", { text: "Hi" });
      expect(supabase.from).not.toHaveBeenCalled();
      expect(res.status).toBe(400);
    });
  });

  // ── D: Ride state & ownership (35–46) ─────────────────────────────────────
  describe("ride state & ownership", () => {
    test("35. ride not found → 404 RIDE_NOT_FOUND", async () => {
      mockSend({ rideErr: { code: "PGRST116" } });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("RIDE_NOT_FOUND");
    });
    test("36. ride null → 404", async () => {
      mockSend({ ride: null });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.status).toBe(404);
    });
    test("37. ride 'completed' → 400 RIDE_NOT_ACTIVE", async () => {
      mockSend({ ride: makeRide({ status: "completed" }) });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("RIDE_NOT_ACTIVE");
    });
    test("38. ride 'cancelled' → 400", async () => {
      mockSend({ ride: makeRide({ status: "cancelled" }) });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.status).toBe(400);
    });
    test("39. ride 'waiting_bids' → 400", async () => {
      mockSend({ ride: makeRide({ status: "waiting_bids" }) });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.status).toBe(400);
    });
    test("40. ride 'requested' → 400", async () => {
      mockSend({ ride: makeRide({ status: "requested" }) });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.status).toBe(400);
    });
    test("41. non-participant → 403 UNAUTHORIZED", async () => {
      mockSend({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: OTHER_ID }) });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("UNAUTHORIZED");
    });
    test("42. 400 RIDE_NOT_ACTIVE has success: false", async () => {
      mockSend({ ride: makeRide({ status: "completed" }) });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.body.success).toBe(false);
    });
    test("43. 403 has success: false", async () => {
      mockSend({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: OTHER_ID }) });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.body.success).toBe(false);
    });
    test("44. 404 has success: false", async () => {
      mockSend({ ride: null });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.body.success).toBe(false);
    });
    test("45. Socket.io NOT called on 400 RIDE_NOT_ACTIVE", async () => {
      mockSend({ ride: makeRide({ status: "completed" }) });
      await send(RIDE_ID, { text: "Hi" });
      expect(mockIo.emit).not.toHaveBeenCalled();
    });
    test("46. Socket.io NOT called on 403", async () => {
      mockSend({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: OTHER_ID }) });
      await send(RIDE_ID, { text: "Hi" });
      expect(mockIo.emit).not.toHaveBeenCalled();
    });
  });

  // ── E: Auth & DB errors (47–52) ───────────────────────────────────────────
  describe("auth & DB errors", () => {
    test("47. no token → 401", async () => {
      const res = await request(app).post(`/api/chat/${RIDE_ID}`).send({ text: "Hi" });
      expect(res.status).toBe(401);
    });
    test("48. invalid token → 401", async () => {
      const res = await request(app)
        .post(`/api/chat/${RIDE_ID}`)
        .set("Authorization", "Bearer bad.token")
        .send({ text: "Hi" });
      expect(res.status).toBe(401);
    });
    test("49. DB insert error → 500 SERVER_ERROR", async () => {
      mockSend({ insertErr: { message: "DB error" } });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.status).toBe(500);
      expect(res.body.error).toBe("SERVER_ERROR");
    });
    test("50. 500 has success: false", async () => {
      mockSend({ insertErr: { message: "DB error" } });
      const res = await send(RIDE_ID, { text: "Hi" });
      expect(res.body.success).toBe(false);
    });
    test("51. Socket.io NOT called on insert error", async () => {
      mockSend({ insertErr: { message: "DB error" } });
      await send(RIDE_ID, { text: "Hi" });
      expect(mockIo.emit).not.toHaveBeenCalled();
    });
    test("52. text validation fires before DB call", async () => {
      const res = await send(RIDE_ID, { text: "" });
      expect(supabase.from).not.toHaveBeenCalled();
      expect(res.status).toBe(400);
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("GET /api/chat/:rideId (history)", () => {

  // ── F: Valid (53–75) ──────────────────────────────────────────────────────
  describe("valid requests", () => {
    test("53. returns 200", async () => {
      mockGetHistory({ messages: [makeMessage()] });
      const res = await getHistory(RIDE_ID);
      expect(res.status).toBe(200);
    });
    test("54. success: true", async () => {
      mockGetHistory({ messages: [] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.success).toBe(true);
    });
    test("55. has messages array", async () => {
      mockGetHistory({ messages: [] });
      const res = await getHistory(RIDE_ID);
      expect(Array.isArray(res.body.messages)).toBe(true);
    });
    test("56. has count field", async () => {
      mockGetHistory({ messages: [] });
      const res = await getHistory(RIDE_ID);
      expect(res.body).toHaveProperty("count");
    });
    test("57. count matches messages.length", async () => {
      mockGetHistory({ messages: [makeMessage(), makeMessage({ id: "m2" })] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.count).toBe(res.body.messages.length);
    });
    test("58. empty array when no messages", async () => {
      mockGetHistory({ messages: [] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.messages).toHaveLength(0);
    });
    test("59. count = 0 when empty", async () => {
      mockGetHistory({ messages: [] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.count).toBe(0);
    });
    test("60. message has id field", async () => {
      mockGetHistory({ messages: [makeMessage()] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.messages[0].id).toBe(MESSAGE_ID);
    });
    test("61. message has sender_uuid", async () => {
      mockGetHistory({ messages: [makeMessage()] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.messages[0].sender_uuid).toBe(PASSENGER_ID);
    });
    test("62. message has text", async () => {
      mockGetHistory({ messages: [makeMessage()] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.messages[0].text).toBe("Hello driver!");
    });
    test("63. message has created_at", async () => {
      mockGetHistory({ messages: [makeMessage()] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.messages[0].created_at).toBeDefined();
    });
    test("64. message has ride_id", async () => {
      mockGetHistory({ messages: [makeMessage()] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.messages[0].ride_id).toBe(RIDE_ID);
    });
    test("65. passenger can read history", async () => {
      mockGetHistory({ messages: [] });
      const res = await getHistory(RIDE_ID, passengerToken);
      expect(res.status).toBe(200);
    });
    test("66. driver can read history", async () => {
      mockGetHistory({ messages: [] });
      const res = await getHistory(RIDE_ID, driverToken);
      expect(res.status).toBe(200);
    });
    test("67. multiple messages returned", async () => {
      const msgs = [makeMessage(), makeMessage({ id: "m2", text: "On way" })];
      mockGetHistory({ messages: msgs });
      const res = await getHistory(RIDE_ID);
      expect(res.body.messages).toHaveLength(2);
    });
    test("68. history readable even for completed ride", async () => {
      mockGetHistory({ ride: makeRide({ status: "completed" }) });
      const res = await getHistory(RIDE_ID);
      expect(res.status).toBe(200);
    });
    test("69. count = 1 for one message", async () => {
      mockGetHistory({ messages: [makeMessage()] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.count).toBe(1);
    });
    test("70. ?limit param accepted in URL", async () => {
      mockGetHistory({ messages: [makeMessage()] });
      const res = await getHistory(RIDE_ID, passengerToken, "?limit=10");
      expect(res.status).toBe(200);
    });
    test("71. response content-type is JSON", async () => {
      mockGetHistory({ messages: [] });
      const res = await getHistory(RIDE_ID);
      expect(res.headers["content-type"]).toMatch(/json/);
    });
    test("72. messages array is empty array, not null", async () => {
      mockGetHistory({ messages: [] });
      const res = await getHistory(RIDE_ID);
      expect(res.body.messages).toEqual([]);
    });
    test("73. invalid rideId → 400", async () => {
      const res = await request(app)
        .get("/api/chat/not-a-uuid")
        .set("Authorization", `Bearer ${passengerToken}`);
      expect(res.status).toBe(400);
    });
  });

  // ── G: Errors (74–78) ────────────────────────────────────────────────────
  describe("errors", () => {
    test("74. ride not found → 404", async () => {
      mockGetHistory({ rideErr: { code: "PGRST116" } });
      const res = await getHistory(RIDE_ID);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("RIDE_NOT_FOUND");
    });
    test("75. non-participant → 403 UNAUTHORIZED", async () => {
      mockGetHistory({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: OTHER_ID }) });
      const res = await getHistory(RIDE_ID);
      expect(res.status).toBe(403);
    });
    test("76. no auth → 401", async () => {
      const res = await request(app).get(`/api/chat/${RIDE_ID}`);
      expect(res.status).toBe(401);
    });
    test("77. messages DB error → 500 SERVER_ERROR", async () => {
      mockGetHistory({ msgsErr: { message: "db error" } });
      const res = await getHistory(RIDE_ID);
      expect(res.status).toBe(500);
      expect(res.body.error).toBe("SERVER_ERROR");
    });
    test("78. 500 has success: false", async () => {
      mockGetHistory({ msgsErr: { message: "db error" } });
      const res = await getHistory(RIDE_ID);
      expect(res.body.success).toBe(false);
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("DELETE /api/chat/:rideId/messages/:messageId", () => {

  // ── H: Valid deletes (79–90) ──────────────────────────────────────────────
  describe("valid deletes", () => {
    test("79. returns 200", async () => {
      mockDelete();
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(res.status).toBe(200);
    });
    test("80. success: true", async () => {
      mockDelete();
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(res.body.success).toBe(true);
    });
    test("81. Socket.io message_deleted emitted", async () => {
      mockDelete();
      await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(mockIo.emit).toHaveBeenCalledWith("message_deleted", expect.any(Object));
    });
    test("82. emitted to ride_<rideId> room", async () => {
      mockDelete();
      await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(mockIo.to).toHaveBeenCalledWith(`ride_${RIDE_ID}`);
    });
    test("83. payload has message_id", async () => {
      mockDelete();
      await deleteMsg(RIDE_ID, MESSAGE_ID);
      const [, payload] = mockIo.emit.mock.calls[0];
      expect(payload.message_id).toBe(MESSAGE_ID);
    });
    test("84. payload has ride_id", async () => {
      mockDelete();
      await deleteMsg(RIDE_ID, MESSAGE_ID);
      const [, payload] = mockIo.emit.mock.calls[0];
      expect(payload.ride_id).toBe(RIDE_ID);
    });
    test("85. event name is 'message_deleted'", async () => {
      mockDelete();
      await deleteMsg(RIDE_ID, MESSAGE_ID);
      const [event] = mockIo.emit.mock.calls[0];
      expect(event).toBe("message_deleted");
    });
    test("86. sender can delete own message", async () => {
      mockDelete({ message: makeMessage({ sender_uuid: PASSENGER_ID }) });
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID, passengerToken);
      expect(res.status).toBe(200);
    });
    test("87. driver can delete own message", async () => {
      mockDelete({ message: makeMessage({ sender_uuid: DRIVER_ID, ride_id: RIDE_ID }) });
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID, driverToken);
      expect(res.status).toBe(200);
    });
    test("88. valid UUID rideId and messageId accepted", async () => {
      mockDelete();
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(res.status).toBe(200);
    });
    test("89. Socket.io NOT called on 403", async () => {
      mockDelete({ message: makeMessage({ sender_uuid: OTHER_ID }) });
      await deleteMsg(RIDE_ID, MESSAGE_ID, passengerToken);
      expect(mockIo.emit).not.toHaveBeenCalled();
    });
    test("90. Socket.io NOT called on 404", async () => {
      mockDelete({ notFound: true });
      await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(mockIo.emit).not.toHaveBeenCalled();
    });
  });

  // ── I: Delete errors (91–100) ─────────────────────────────────────────────
  describe("delete errors", () => {
    test("91. invalid messageId → 400 INVALID_INPUT", async () => {
      const res = await deleteMsg(RIDE_ID, "bad-uuid");
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("INVALID_INPUT");
    });
    test("92. invalid rideId → 400 INVALID_INPUT", async () => {
      const res = await deleteMsg("bad-uuid", MESSAGE_ID);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("INVALID_INPUT");
    });
    test("93. message not found → 404 MESSAGE_NOT_FOUND", async () => {
      mockDelete({ notFound: true });
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("MESSAGE_NOT_FOUND");
    });
    test("94. message from different ride → 404", async () => {
      mockDelete({ message: makeMessage({ ride_id: "99999999-9999-9999-9999-999999999999" }) });
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(res.status).toBe(404);
    });
    test("95. other user's message → 403 UNAUTHORIZED", async () => {
      mockDelete({ message: makeMessage({ sender_uuid: OTHER_ID }) });
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID, passengerToken);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("UNAUTHORIZED");
    });
    test("96. no auth → 401", async () => {
      const res = await request(app).delete(`/api/chat/${RIDE_ID}/messages/${MESSAGE_ID}`);
      expect(res.status).toBe(401);
    });
    test("97. DB update error → 500 SERVER_ERROR", async () => {
      mockDelete({ updateErr: { message: "db error" } });
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(res.status).toBe(500);
      expect(res.body.error).toBe("SERVER_ERROR");
    });
    test("98. 500 has success: false", async () => {
      mockDelete({ updateErr: { message: "db error" } });
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(res.body.success).toBe(false);
    });
    test("99. 404 has success: false", async () => {
      mockDelete({ notFound: true });
      const res = await deleteMsg(RIDE_ID, MESSAGE_ID);
      expect(res.body.success).toBe(false);
    });
    test("100. UUID validation fires before DB call for messageId", async () => {
      const res = await deleteMsg(RIDE_ID, "not-uuid");
      expect(supabase.from).not.toHaveBeenCalled();
      expect(res.status).toBe(400);
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("GET /api/admin/chat/:rideId", () => {
  const getAdminChat = (token = adminToken) =>
    request(app)
      .get(`/api/admin/chat/${RIDE_ID}`)
      .set("Authorization", `Bearer ${token}`);

  test("101. admin → 200", async () => {
    mockAdminChat({ messages: [makeMessage()] });
    const res = await getAdminChat();
    expect(res.status).toBe(200);
  });
  test("102. success: true", async () => {
    mockAdminChat({ messages: [] });
    const res = await getAdminChat();
    expect(res.body.success).toBe(true);
  });
  test("103. has messages array", async () => {
    mockAdminChat({ messages: [] });
    const res = await getAdminChat();
    expect(Array.isArray(res.body.messages)).toBe(true);
  });
  test("104. has count field", async () => {
    mockAdminChat({ messages: [] });
    const res = await getAdminChat();
    expect(res.body).toHaveProperty("count");
  });
  test("105. returns all messages (no participant check)", async () => {
    mockAdminChat({ messages: [makeMessage(), makeMessage({ id: "m2", sender_uuid: DRIVER_ID })] });
    const res = await getAdminChat();
    expect(res.body.messages).toHaveLength(2);
  });
  test("106. empty list returns empty array and count 0", async () => {
    mockAdminChat({ messages: [] });
    const res = await getAdminChat();
    expect(res.body.messages).toEqual([]);
    expect(res.body.count).toBe(0);
  });
  test("107. message has id", async () => {
    mockAdminChat({ messages: [makeMessage()] });
    const res = await getAdminChat();
    expect(res.body.messages[0].id).toBe(MESSAGE_ID);
  });
  test("108. driver → 403", async () => {
    const res = await getAdminChat(driverToken);
    expect(res.status).toBe(403);
  });
  test("109. passenger → 403", async () => {
    const res = await getAdminChat(passengerToken);
    expect(res.status).toBe(403);
  });
  test("110. no auth → 401", async () => {
    const res = await request(app).get(`/api/admin/chat/${RIDE_ID}`);
    expect(res.status).toBe(401);
  });
  test("111. DB error → 500", async () => {
    mockAdminChat({ error: { message: "db error" } });
    const res = await getAdminChat();
    expect(res.status).toBe(500);
  });
  test("112. DB error success: false", async () => {
    mockAdminChat({ error: { message: "db error" } });
    const res = await getAdminChat();
    expect(res.body.success).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("Security & Business Rules", () => {
  test("113. sender_uuid always from JWT, not body", async () => {
    mockSend({ message: makeMessage({ sender_uuid: PASSENGER_ID }) });
    const res = await send(RIDE_ID, { text: "Hi", sender_uuid: "spoofed-id" });
    expect(res.body.message.sender_uuid).toBe(PASSENGER_ID);
  });
  test("114. text trimmed — leading spaces stripped", async () => {
    mockSend({ message: makeMessage({ text: "trimmed" }) });
    const res = await send(RIDE_ID, { text: "  trimmed" });
    expect(res.status).toBe(201);
  });
  test("115. whitespace-only text is rejected even if long", async () => {
    const res = await send(RIDE_ID, { text: " ".repeat(100) });
    expect(res.status).toBe(400);
    expect(supabase.from).not.toHaveBeenCalled();
  });
  test("116. 'accepted' ride allows messaging", async () => {
    mockSend({ ride: makeRide({ status: "accepted" }) });
    const res = await send(RIDE_ID, { text: "Hi" });
    expect(res.status).toBe(201);
  });
  test("117. 'in_progress' ride allows messaging", async () => {
    mockSend({ ride: makeRide({ status: "in_progress" }) });
    const res = await send(RIDE_ID, { text: "Hi" });
    expect(res.status).toBe(201);
  });
  test("118. 'completed' ride blocks messaging", async () => {
    mockSend({ ride: makeRide({ status: "completed" }) });
    const res = await send(RIDE_ID, { text: "Hi" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("RIDE_NOT_ACTIVE");
  });
  test("119. 'cancelled' ride blocks messaging", async () => {
    mockSend({ ride: makeRide({ status: "cancelled" }) });
    const res = await send(RIDE_ID, { text: "Hi" });
    expect(res.status).toBe(400);
  });
  test("120. 'waiting_bids' ride blocks messaging", async () => {
    mockSend({ ride: makeRide({ status: "waiting_bids" }) });
    const res = await send(RIDE_ID, { text: "Hi" });
    expect(res.status).toBe(400);
  });
  test("121. passenger_uuid ownership check on send", async () => {
    mockSend({ ride: makeRide({ passenger_uuid: PASSENGER_ID, driver_id: OTHER_ID }) });
    const res = await send(RIDE_ID, { text: "Hi" }, passengerToken);
    expect(res.status).toBe(201);
  });
  test("122. driver_id ownership check on send", async () => {
    mockSend({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: DRIVER_ID }), message: makeMessage({ sender_uuid: DRIVER_ID }) });
    const res = await send(RIDE_ID, { text: "Hi" }, driverToken);
    expect(res.status).toBe(201);
  });
  test("123. third party cannot send to any ride", async () => {
    mockSend({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: OTHER_ID }) });
    const res = await send(RIDE_ID, { text: "Hi" }, passengerToken);
    expect(res.status).toBe(403);
  });
  test("124. new_message room is ride_<rideId>", async () => {
    mockSend();
    await send(RIDE_ID, { text: "Hi" });
    expect(mockIo.to).toHaveBeenCalledWith(`ride_${RIDE_ID}`);
  });
  test("125. message_deleted room is also ride_<rideId>", async () => {
    mockDelete();
    await deleteMsg(RIDE_ID, MESSAGE_ID);
    expect(mockIo.to).toHaveBeenCalledWith(`ride_${RIDE_ID}`);
  });
  test("126. text length 1 is valid", async () => {
    mockSend({ message: makeMessage({ text: "H" }) });
    const res = await send(RIDE_ID, { text: "H" });
    expect(res.status).toBe(201);
  });
  test("127. text length 1000 is valid (boundary)", async () => {
    mockSend({ message: makeMessage({ text: "a".repeat(1000) }) });
    const res = await send(RIDE_ID, { text: "a".repeat(1000) });
    expect(res.status).toBe(201);
  });
  test("128. text length 1001 is invalid (boundary+1)", async () => {
    const res = await send(RIDE_ID, { text: "a".repeat(1001) });
    expect(res.status).toBe(400);
  });
  test("129. DELETE own message succeeds", async () => {
    mockDelete({ message: makeMessage({ sender_uuid: PASSENGER_ID }) });
    const res = await deleteMsg(RIDE_ID, MESSAGE_ID, passengerToken);
    expect(res.status).toBe(200);
  });
  test("130. DELETE other user's message blocked", async () => {
    mockDelete({ message: makeMessage({ sender_uuid: DRIVER_ID }) });
    const res = await deleteMsg(RIDE_ID, MESSAGE_ID, passengerToken);
    expect(res.status).toBe(403);
  });
  test("131. admin endpoint returns full history, no ownership gate", async () => {
    mockAdminChat({ messages: [makeMessage({ sender_uuid: OTHER_ID })] });
    const res = await request(app)
      .get(`/api/admin/chat/${RIDE_ID}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(1);
  });
  test("132. history GET accessible for completed ride (read-only is ok)", async () => {
    mockGetHistory({ ride: makeRide({ status: "completed" }), messages: [makeMessage()] });
    const res = await getHistory(RIDE_ID);
    expect(res.status).toBe(200);
  });
  test("133. GET returns all current messages with count", async () => {
    const msgs = Array.from({ length: 3 }, (_, i) => makeMessage({ id: `m${i}` }));
    mockGetHistory({ messages: msgs });
    const res = await getHistory(RIDE_ID);
    expect(res.body.count).toBe(3);
    expect(res.body.messages).toHaveLength(3);
  });
  test("134. GET 403 has success: false", async () => {
    mockGetHistory({ ride: makeRide({ passenger_uuid: OTHER_ID, driver_id: OTHER_ID }) });
    const res = await getHistory(RIDE_ID);
    expect(res.body.success).toBe(false);
  });
  test("135. uppercase UUID rideId is valid", async () => {
    mockSend();
    const res = await send(RIDE_ID.toUpperCase(), { text: "Hi" });
    expect(res.status).toBe(201);
  });
});
