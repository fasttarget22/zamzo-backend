# Zamzo Bidding System — Deployment Guide

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | 18+ |
| npm | 8+ |
| Supabase (PostgreSQL 13+) | hosted or self-hosted |
| Socket.io | already in package.json |

Prior migrations must be applied: `001_users.sql`, `002_rides.sql`

---

## 1. Database Migration

Run `migrations/003_bids.sql` in the Supabase SQL Editor:

```sql
-- Creates: bids, bid_history tables + indexes + RLS + updated_at trigger
```

The migration is idempotent — safe to re-run (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`).

**New tables:**

| Table | Purpose |
|---|---|
| `bids` | Driver price offers with 30-second expiry |
| `bid_history` | Passenger counter offers with 30-second expiry |

---

## 2. Environment Variables

No new variables required. Verify `.env` contains:

```env
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_KEY=your-service-key
JWT_SECRET=your-32-char-secret
```

---

## 3. Install & Start

```bash
npm install
npm start       # node server.js
```

---

## 4. Run Tests

```bash
npx jest bids.test.js --verbose    # 225 tests, all pass
npm test                            # full suite (auth + rides + bids)
```

Expected totals: 155 auth + 203 rides + 225 bids = **583 tests, 100% pass**.

---

## 5. New Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/bids/submit` | Driver JWT | Submit bid on a ride |
| GET | `/api/bids/ride/:ride_id` | Any JWT | View active bids for a ride |
| POST | `/api/bids/:bid_id/accept` | Passenger JWT | Accept a driver's bid |
| POST | `/api/bids/:bid_id/counter` | Passenger JWT | Counter a driver's bid |
| POST | `/api/bids/counter/:counter_id/respond` | Driver JWT | Accept or reject a counter |

---

## 6. Route Registration

The bids router must be mounted in `server.js` or `app.js`:

```javascript
const bidsRouter = require("./src/routes/bids");
app.use("/api/bids", bidsRouter);
```

**Route ordering in `bids.js` is critical** — literal paths must be registered before parameterized ones:
1. `POST /submit` (literal)
2. `GET /ride/:ride_id` (literal "ride")
3. `POST /counter/:counter_id/respond` (literal "counter")
4. `POST /:bid_id/accept` (parameterized)
5. `POST /:bid_id/counter` (parameterized)

---

## 7. WebSocket Configuration

Uses the existing Socket.io server. No additional configuration required.

Drivers and passengers must:
1. Connect with a valid JWT: `{ auth: { token: "..." } }`
2. Their socket is automatically placed in `user_{userId}` room

**Events emitted by this system:**

| Event | Room | Recipient |
|---|---|---|
| `bid_received` | `user_{passenger_uuid}` | Passenger — new driver bid arrived |
| `ride_accepted` | `user_{driver_id}` | Winning driver — pickup instructions |
| `ride_lost` | `user_{other_driver}` | Losing drivers — ride was taken |
| `counter_offer` | `user_{driver_id}` | Driver — passenger countered |
| `counter_response` | `user_{passenger_uuid}` | Passenger — driver responded to counter |

---

## 8. Tuning Constants (in `src/routes/bids.js`)

| Constant | Default | Description |
|---|---|---|
| `BID_EXPIRY_MS` | 30000 (30 s) | How long a bid is valid |
| `COUNTER_EXPIRY_MS` | 30000 (30 s) | How long a counter offer is valid |
| `RATE_LIMIT_PER_HOUR` | 100 | Max bids per driver per hour |
| `MIN_PRICE_PKR` | 50 | Minimum bid/counter price |
| `MAX_PRICE_PKR` | 5000 | Maximum bid/counter price |

---

## 9. Production Checklist

- [ ] `migrations/003_bids.sql` applied to production DB
- [ ] Bids router mounted in `server.js` (`app.use("/api/bids", bidsRouter)`)
- [ ] `npm test` passes: 583 tests total (auth + rides + bids)
- [ ] WebSocket server accessible (sticky sessions or Redis adapter for multi-instance)
- [ ] HTTPS enabled (JWT in WebSocket auth header)
- [ ] `BID_EXPIRY_MS` tuned for expected network latency in Pakistan
- [ ] Supabase connection pool sized for bid volume (each submit = 5 DB calls)
- [ ] `RATE_LIMIT_PER_HOUR` reviewed against expected driver density per city

---

## 10. Load Characteristics

Each API call makes the following number of Supabase queries:

| Endpoint | DB calls | Notes |
|---|---|---|
| POST /submit | 5 | ride check, driver check, rate limit, duplicate, insert |
| GET /ride/:id | 3 | lazy expire update, ride check, bid list |
| POST /accept | 5 | bid, ride, update bid, update ride, reject others |
| POST /counter | 3 | bid, ride, insert counter |
| POST /counter/respond (accept) | 6 | counter, bid, update counter, update bid, update ride, reject others |
| POST /counter/respond (reject) | 4 | counter, bid, update counter, get passenger |

Scale the Supabase connection pool (default 20) accordingly. At 100 concurrent /submit calls, peak connections = 500. Consider Supabase's PgBouncer pooler for high-traffic deployments.
