# Ratings System — Deployment Checklist

## 1. Run Migration

In **Supabase Dashboard → SQL Editor**, run `migrations/006_ratings.sql`.

Safe to re-run (uses `IF NOT EXISTS`, `DO $$ … $$` guards).

**What it does:**
- Renames `rated_id` → `ratee_id` if schema.sql's old column name is present
- Adds `ratee_id TEXT` (in case the table was created fresh)
- Adds `rater_type TEXT` with check constraint (`passenger` / `driver` / `admin`)
- Creates 5 indexes on `ratings` (ratee_id, rater_id, ride_id, created_at, rater_type)
- Enables Row-Level Security; adds service-role policy

---

## 2. Verify Table Shape

**`ratings`** must have:

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | `gen_random_uuid()` |
| `ride_id` | uuid FK → rides | NOT NULL |
| `rater_id` | text FK → users | NOT NULL |
| `ratee_id` | text | NOT NULL after migration |
| `rater_type` | text | `passenger` / `driver` / `admin` |
| `stars` | int | 1–5, NOT NULL |
| `comment` | text | nullable |
| `created_at` | timestamptz | NOT NULL |
| UNIQUE | `(ride_id, rater_id)` | one rating per person per ride |

---

## 3. Routes Already Registered

`server.js` already mounts `/api/ratings` — no changes needed.

---

## 4. Run Tests

```bash
npx jest ratings.test.js --verbose
# 156 tests should pass
```

Run the full suite to confirm no regressions:

```bash
npx jest
# 1003 tests should pass
```

---

## 5. Socket.io — Receiving Rating Notifications

When a rating is submitted, the ratee receives a real-time notification in their personal room:

```javascript
// Client-side (passenger or driver app)
socket.on("new_rating", (payload) => {
  // payload: { rating_id, stars, rater_type, ride_id }
  console.log(`You received a ${payload.stars}-star rating!`);
});
```

The server puts each authenticated user in room `user_<userId>` on connection.

---

## 6. Smoke Tests (Production)

```bash
# Submit a rating (passenger rates driver)
curl -X POST https://your-api.com/api/ratings/submit \
  -H "Authorization: Bearer <passenger-token>" \
  -H "Content-Type: application/json" \
  -d '{"rideId":"<ride-uuid>","rateeId":"<driver-uuid>","stars":5,"comment":"Great driver"}'

# Get a driver's public rating (no auth)
curl https://your-api.com/api/ratings/user/<driver-uuid>

# Pending rides to rate
curl https://your-api.com/api/ratings/pending \
  -H "Authorization: Bearer <passenger-token>"

# Admin view
curl https://your-api.com/api/admin/ratings \
  -H "Authorization: Bearer <admin-token>"
```

---

## 7. Integration Note — bids.js

When a bid is accepted, `bids.js` stores the driver's UUID in `rides.driver_id`. The ratings
ownership check (`ride.driver_id === raterId`) relies on this column being populated. Verify
this in production by confirming that after a bid acceptance, `SELECT driver_id FROM rides WHERE id = '<ride-id>'`
returns the driver's UUID.
