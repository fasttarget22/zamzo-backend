# Zamzo Ride Request System — Deployment Guide

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | 18+ |
| npm | 8+ |
| Supabase (PostgreSQL 13+) | hosted or self-hosted |
| Socket.io | already in package.json |

---

## 1. Database Migration

Run `migrations/002_rides.sql` in the Supabase SQL Editor (after `001_users.sql`):

```sql
-- Adds pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
-- estimated_fare, expires_at, cancelled_at, completed_at,
-- passenger_uuid to the rides table.
```

The migration is idempotent — safe to re-run.

---

## 2. Environment Variables

No new variables required for the ride system. Verify these exist in `.env`:

```env
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_KEY=your-service-key
JWT_SECRET=your-32-char-secret
```

---

## 3. Install & Start

```bash
npm install          # bcrypt, jest, supertest already present
npm start            # node server.js
```

---

## 4. Run Tests

```bash
npx jest rides.test.js --verbose   # 203 tests, all pass
npm test                            # full suite (auth + rides)
```

---

## 5. New Endpoints

| Method | Path | Description |
|---|---|---|
| POST | `/api/rides/request` | Create ride, notify nearby drivers |
| GET | `/api/rides/:id` | Get ride details |
| DELETE | `/api/rides/:id` | Passenger cancels ride |
| GET | `/api/rides/:id/nearby-drivers` | Drivers within 5 km of pickup |

Existing endpoints (`/create`, `/active`, `/history`, `/:id/cancel`, `/:id/complete`) are preserved unchanged.

---

## 6. WebSocket Configuration

The ride system uses the existing Socket.io server. Drivers must:

1. Connect with a valid JWT: `{ auth: { token: "..." } }`
2. Their socket is automatically placed in room `user_{userId}`
3. Ride broadcasts are sent to `user_{driverId}` for each driver within 5 km

No additional WebSocket configuration is needed.

---

## 7. Tuning Constants (in `src/routes/rides.js`)

| Constant | Default | Description |
|---|---|---|
| `RIDE_RADIUS_KM` | 5 | Broadcast radius for nearby drivers |
| `RIDE_EXPIRY_MS` | 300000 (5 min) | How long a ride waits for acceptance |
| `FARE_BASE_PKR` | 100 | Base fare in PKR |
| `FARE_PER_KM_PKR` | 20 | Per-km rate in PKR |
| `RATE_LIMIT_PER_HOUR` | 10 | Max ride requests per passenger per hour |
| `MAX_CONCURRENT_RIDES` | 3 | Max active rides per passenger |
| `AVG_SPEED_KMH` | 30 | Used for ETA estimation |

---

## 8. Production Checklist

- [ ] `migrations/002_rides.sql` applied to production DB
- [ ] `driver_locations` table populated (drivers sending GPS pings)
- [ ] WebSocket server accessible (load balancer with sticky sessions or Redis adapter)
- [ ] `npm test` passes: 203 rides tests + 155 auth tests = 358 total
- [ ] HTTPS enabled (WebSocket events contain location data)
