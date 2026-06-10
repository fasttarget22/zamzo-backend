# Safety & SOS — Deployment Checklist

## 1. Run Migration

In **Supabase Dashboard → SQL Editor**, run `migrations/005_safety.sql`.

Safe to re-run (uses `ADD COLUMN IF NOT EXISTS` / `CREATE TABLE IF NOT EXISTS`).

**What it does:**
- Adds `triggered_at` (timestamptz) and `message` (text) to `sos_alerts`
- Creates `trip_shares` table with a unique `token` index
- Creates 6 indexes for safety queries
- Enables Row-Level Security on `sos_alerts`, `trusted_contacts`, `trip_shares`

---

## 2. Verify Table Shape

**`sos_alerts`** must have:
- `id` (uuid PK)
- `user_id` (text FK)
- `lat`, `lng` (float8)
- `message` (text, nullable)
- `triggered_at` (timestamptz)

**`trusted_contacts`** must have:
- `id` (uuid PK)
- `user_id` (text FK)
- `name` (text)
- `phone_number` (text)
- `created_at` (timestamptz)

**`trip_shares`** must have:
- `id` (uuid PK)
- `user_id` (text FK)
- `ride_id` (uuid FK, nullable)
- `token` (text, UNIQUE)
- `expires_at` (timestamptz)
- `created_at` (timestamptz)

---

## 3. Routes Already Registered

`server.js` already mounts `/api/safety` — no changes needed.

---

## 4. Run Tests

```bash
npx jest safety.test.js --verbose
# All 132 tests should pass
```

Run the full suite to confirm no regressions:
```bash
npx jest
# 847 tests should pass (715 + 132)
```

---

## 5. Admin Socket.io Setup

Admins must connect to the WebSocket server with a valid JWT to receive real-time SOS alerts:

```javascript
const socket = io("https://your-api.com", {
  auth: { token: adminJwt }
});

socket.on("sos_triggered", (payload) => {
  console.log("SOS!", payload);
  // payload: { userId, lat, lng, message, timestamp }
});
```

The server automatically adds `userType: "admin"` users to the `admins` room on connection (`server.js` line 90).

---

## 6. Trip Share Page

The share link format is `https://zamzo.pk/track/:token`.

The mobile app / web front-end should call `GET /api/safety/share-trip/:token` to fetch trip data and render the map. No authentication is required for this endpoint.

---

## 7. Masked Calls (Future)

`POST /api/safety/masked-call` is a stub. To activate:
1. Create a Twilio account or contact a local Pakistani VoIP provider
2. Add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` to `.env`
3. Replace the stub in `safety.js` with a Twilio Programmable Voice call

---

## 8. Smoke Test (Production)

```bash
# Admin gets SOS alerts
curl -H "Authorization: Bearer <admin-token>" \
  https://your-api.com/api/admin/sos/alerts

# Trigger test SOS
curl -X POST -H "Authorization: Bearer <driver-token>" \
  -H "Content-Type: application/json" \
  -d '{"lat":33.6844,"lng":73.0479}' \
  https://your-api.com/api/safety/sos

# Get contacts
curl -H "Authorization: Bearer <driver-token>" \
  https://your-api.com/api/safety/contacts
```
