# In-App Chat — Deployment Checklist

## 1. Run Migration

In **Supabase Dashboard → SQL Editor**, run `migrations/007_chat.sql`.

Safe to re-run (uses `ADD COLUMN IF NOT EXISTS`, `DO $$ … $$` guards).

**What it does:**
- Adds `sender_uuid UUID` — stores the JWT userId (UUID) of the sender
- Adds `is_deleted BOOLEAN DEFAULT FALSE` — for soft delete support
- Adds `deleted_at TIMESTAMPTZ` — timestamp of soft delete
- Creates 3 performance indexes on `chat_messages`
- Enables Row-Level Security; adds service-role policy

---

## 2. Verify Table Shape

**`chat_messages`** must have:

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | `gen_random_uuid()` |
| `ride_id` | uuid FK → rides | NOT NULL |
| `sender_id` | text | Legacy column (may be unused or empty) |
| `sender_uuid` | uuid | NEW — JWT userId of sender |
| `text` | text | NOT NULL |
| `is_deleted` | boolean | NOT NULL, DEFAULT false |
| `deleted_at` | timestamptz | Nullable |
| `created_at` | timestamptz | NOT NULL |

---

## 3. Routes Already Registered

`server.js` already mounts `/api/chat` — no changes needed.

---

## 4. Run Tests

```bash
npx jest chat.test.js --verbose
# 135 tests should pass
```

Run the full suite:
```bash
npx jest
# 1138 tests should pass
```

---

## 5. Socket.io Room Setup

The `ride_<rideId>` room is the broadcast target for all chat events.

**Auto-join on connection** (server.js): users are auto-joined to active ride rooms on WebSocket connect.

**Manual join**: clients emit `join_ride` for newly created rides:
```javascript
socket.emit("join_ride", rideId);
```

**Receiving messages:**
```javascript
socket.on("new_message", (message) => {
  // { id, ride_id, sender_uuid, text, is_deleted, created_at }
  appendToChat(message);
});

socket.on("message_deleted", ({ message_id, ride_id }) => {
  removeFromChat(message_id);
});
```

---

## 6. Smoke Tests (Production)

```bash
RIDE=<ride-uuid>
PASS_TOKEN=<passenger-bearer>
DRIVER_TOKEN=<driver-bearer>

# Send message (passenger)
curl -X POST https://your-api.com/api/chat/$RIDE \
  -H "Authorization: Bearer $PASS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"text": "Hello!"}'

# Send message (driver)
curl -X POST https://your-api.com/api/chat/$RIDE \
  -H "Authorization: Bearer $DRIVER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"text": "On my way!"}'

# Get history
curl https://your-api.com/api/chat/$RIDE \
  -H "Authorization: Bearer $PASS_TOKEN"

# Admin view
curl https://your-api.com/api/admin/chat/$RIDE \
  -H "Authorization: Bearer <admin-token>"
```

---

## 7. Integration Note — Ride Status

The send endpoint (`POST /api/chat/:rideId`) only allows messaging when the ride status is `accepted` or `in_progress`. Ensure bids.js sets `status = "accepted"` when a bid is accepted (already the case as of Task 3).

Message history (`GET /api/chat/:rideId`) is accessible for any ride status — users can review chat history after a ride completes.
