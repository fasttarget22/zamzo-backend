# Zamzo Backend — Deployment Guide

Pakistan's zero-commission ride-hailing backend. No commission ever.

---

## System Requirements

| Component | Minimum | Recommended |
|-----------|---------|-------------|
| Node.js   | 18 LTS  | 20 LTS      |
| RAM       | 512 MB  | 1 GB        |
| CPU       | 1 vCPU  | 2 vCPU      |

---

## Features (10 Systems, 1603 Tests)

| # | Feature                   | Routes                        | Tests |
|---|---------------------------|-------------------------------|-------|
| 1 | Authentication (OTP)      | `/api/auth`                   | 155   |
| 2 | Ride Requests             | `/api/rides`                  | 203   |
| 3 | Bidding & Counter-offers  | `/api/bids`                   | 225   |
| 4 | Manual Payments           | `/api/payments`, `/api/admin` | 132   |
| 5 | Safety & SOS              | `/api/safety`                 | —     |
| 6 | Ratings                   | `/api/ratings`                | —     |
| 7 | In-App Chat               | `/api/chat`                   | —     |
| 8 | Referral System           | `/api/referrals`              | 160   |
| 9 | Driver Verification       | `/api/verification`           | 160   |
| 10| Integration & Deployment  | All routes                    | 145   |

**Total: 1603 tests, all passing.**

---

## Payment Model (Critical)

- **Zero commission** — Zamzo charges drivers NOTHING per ride
- **PKR 1500/month** subscription (manual collection — no payment gateway)
- **60-day free trial** for all new drivers
- Admin physically collects cash/bank transfer and records via `POST /api/admin/payment/record`
- Admin can regenerate trial unlimited times via `POST /api/admin/trial/regenerate`

---

## Database Setup (Supabase)

### Create Project
1. Go to [supabase.com](https://supabase.com) → New Project
2. Copy `Project URL` and `service_role` key (NOT the anon key)

### Run Migrations in Order

```sql
-- Run each file in Supabase SQL editor or via psql

-- 001: Users & Auth
\i migrations/001_users.sql

-- 002: Rides
\i migrations/002_rides.sql

-- 003: Bids & Counter-offers
\i migrations/003_bids.sql

-- 004: Driver Payments
\i migrations/004_driver_payments.sql

-- 005: Safety & SOS
\i migrations/005_safety.sql

-- 006: Ratings
\i migrations/006_ratings.sql

-- 007: Chat Messages
\i migrations/007_chat.sql

-- 008: Referral System
\i migrations/008_referrals.sql

-- 009: Driver Verification Documents
\i migrations/009_verification.sql
```

> **Note:** Each migration is idempotent (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`). Safe to re-run.

### Row Level Security
All queries use the **service role key** which bypasses RLS. Keep this key server-side only. RLS policies are optional but recommended for extra defense in depth.

---

## Environment Setup

```bash
# Copy the template
cp .env.example .env
```

Edit `.env` with your values:

```env
PORT=3000
NODE_ENV=production

# From Supabase dashboard → Settings → API
SUPABASE_URL=https://your-project-id.supabase.co
SUPABASE_SERVICE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI...

# Generate a strong secret:
# node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
JWT_SECRET=your-64-char-random-string-here

# Comma-separated allowed origins for CORS
ALLOWED_ORIGINS=https://zamzo.pk,https://admin.zamzo.pk,https://app.zamzo.pk

# Rate limiting (defaults shown, tune for production)
RATE_LIMIT_OTP_WINDOW_MS=900000
RATE_LIMIT_OTP_MAX=5
RATE_LIMIT_AUTH_WINDOW_MS=900000
RATE_LIMIT_AUTH_MAX=50
RATE_LIMIT_API_WINDOW_MS=900000
RATE_LIMIT_API_MAX=500

# Twilio for real OTP SMS (remove to use console.log mode in dev)
# TWILIO_ACCOUNT_SID=ACxxxxxxxx
# TWILIO_AUTH_TOKEN=xxxxxxxx
# TWILIO_FROM=+1xxxxxxxxxx
```

---

## Local Development

```bash
# Install dependencies
npm install

# Run dev server with auto-reload
npm run dev

# Run all tests
npm test

# Run specific test file
npm run test:integration
npm run test:verification
npm run test:referrals

# Coverage report
npm run test:coverage
```

Health check: `curl http://localhost:3000/health`

---

## Production Deployment

### Option A: Render (Recommended)

1. Push code to GitHub
2. New Web Service → connect your repo
3. Build command: `npm install`
4. Start command: `npm start`
5. Add all env vars from `.env` in the Render dashboard
6. Deploy

Render assigns a public URL. Use it as your API base URL.

### Option B: Railway

```bash
railway login
railway init
railway up
railway variables set PORT=3000 NODE_ENV=production JWT_SECRET=... SUPABASE_URL=... SUPABASE_SERVICE_KEY=...
```

### Option C: Ubuntu VPS (DigitalOcean / Linode)

```bash
# Install Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Clone and install
git clone https://github.com/your-org/zamzo-backend.git /opt/zamzo
cd /opt/zamzo
npm install --production

# Create .env
nano .env   # paste all env vars

# Install PM2 process manager
sudo npm install -g pm2

# Start with PM2
pm2 start server.js --name zamzo --env production
pm2 startup     # auto-start on server reboot
pm2 save

# Nginx reverse proxy (optional but recommended)
sudo apt install nginx -y
```

Nginx config (`/etc/nginx/sites-available/zamzo`):
```nginx
server {
    listen 80;
    server_name api.zamzo.pk;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_cache_bypass $http_upgrade;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/zamzo /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# HTTPS with Let's Encrypt
sudo apt install certbot python3-certbot-nginx -y
sudo certbot --nginx -d api.zamzo.pk
```

---

## Security Features (Production-Ready)

| Feature | Implementation |
|---------|---------------|
| HTTP Security Headers | `helmet` — CSP, HSTS, X-Frame-Options, X-Content-Type-Options |
| Rate Limiting | `express-rate-limit` — 5 OTP/15min, 50 auth/15min, 500 API/15min |
| JWT Authentication | 32+ char secret, all endpoints protected |
| CORS | Explicit origin whitelist via `ALLOWED_ORIGINS` |
| Body Size Limit | `express.json({ limit: "1mb" })` |
| Input Validation | All routes validate input before DB access |
| SQL Injection | Supabase parameterised queries (no raw SQL) |
| Graceful Shutdown | SIGTERM/SIGINT handled, 10s force-exit timeout |
| Error Handling | Global error handler, no stack traces in production |
| Compression | gzip via `compression` middleware |

---

## API Overview

### Authentication (`/api/auth`)
```
POST /api/auth/send-otp        — Request OTP (rate limited: 5/15min)
POST /api/auth/verify-otp      — Verify OTP → returns JWT
POST /api/auth/refresh-token   — Refresh expired JWT
```

### Rides (`/api/rides`)
```
POST /api/rides/request        — Passenger creates ride request
GET  /api/rides/active         — Get active ride
GET  /api/rides/history        — Ride history
GET  /api/rides/:id            — Single ride details
PUT  /api/rides/:id/cancel     — Cancel ride
PUT  /api/rides/:id/complete   — Mark ride complete
```

### Bidding (`/api/bids`)
```
POST /api/bids/submit          — Driver submits bid
POST /api/bids/:id/accept      — Passenger accepts bid
POST /api/bids/:id/counter     — Passenger counter-offers
GET  /api/bids/ride/:rideId    — All bids for a ride
```

### Payments (`/api/payments`)
```
GET  /api/payments/status      — Driver payment status
GET  /api/payments/history     — Payment history
```

### Safety (`/api/safety`)
```
POST /api/safety/sos           — Trigger emergency SOS
GET  /api/safety/contacts      — Get emergency contacts
POST /api/safety/contacts      — Add emergency contact
DELETE /api/safety/contacts/:id — Remove contact
POST /api/safety/share-trip    — Share live trip link
```

### Referrals (`/api/referrals`)
```
GET  /api/referrals/my-code    — Get/create my referral code
GET  /api/referrals/stats      — Referral earnings summary
POST /api/referrals/apply      — Apply a referral code
GET  /api/referrals/leaderboard — Top 10 referrers (public)
```

**Rewards:** Referrer earns PKR 100, referred user earns PKR 50. Referred drivers get +7 trial days.

### Verification (`/api/verification`)
```
POST /api/verification/submit  — Driver submits CNIC/license/vehicle docs
GET  /api/verification/status  — Check verification status
```

### Admin (`/api/admin`)
```
GET  /api/admin/dashboard                      — System stats
GET  /api/admin/drivers                        — All drivers
POST /api/admin/payment/record                 — Record manual PKR 1500 payment
POST /api/admin/trial/regenerate               — Extend driver's 60-day trial
GET  /api/admin/payments/overdue               — Overdue drivers list
GET  /api/admin/verifications                  — Pending verification queue
GET  /api/admin/verifications/all              — All verifications (?status=)
GET  /api/admin/verifications/:driverId        — Single driver record
PUT  /api/admin/verifications/:driverId/approve — Approve driver documents
PUT  /api/admin/verifications/:driverId/reject  — Reject with reason
GET  /api/admin/sos/alerts                     — SOS alert history
GET  /api/admin/ratings                        — Recent ratings
GET  /api/admin/chat/:rideId                   — Full chat audit log
```

---

## Real-time (Socket.io)

Connect with JWT:
```javascript
const socket = io("https://api.zamzo.pk", {
  auth: { token: "Bearer <jwt>" }
});
```

### Events Emitted by Server
| Event | Payload | Description |
|-------|---------|-------------|
| `new_bid` | `{ bid }` | New bid on your ride |
| `bid_accepted` | `{ bid, ride }` | Your bid was accepted |
| `ride_completed` | `{ rideId }` | Ride finished |
| `sos_alert` | `{ alert }` | SOS triggered (admins) |
| `new_message` | `{ message }` | Chat message |
| `verification_approved` | `{ driverId, verifiedAt }` | Documents approved |
| `verification_rejected` | `{ driverId, reason }` | Documents rejected |

### Client Events
| Event | Payload | Description |
|-------|---------|-------------|
| `join_ride` | `rideId` | Join a ride room |
| `leave_ride` | `rideId` | Leave a ride room |

---

## Production Checklist

- [ ] Set `NODE_ENV=production` in env
- [ ] Set strong `JWT_SECRET` (64+ random chars)
- [ ] Set `ALLOWED_ORIGINS` to actual domain(s) only
- [ ] Run all 9 database migrations in order
- [ ] Configure Twilio for real SMS OTP
- [ ] Enable HTTPS (Let's Encrypt / Render auto-SSL)
- [ ] Set up PM2 with `pm2 startup && pm2 save`
- [ ] Configure Nginx reverse proxy
- [ ] Tune rate limits for expected traffic
- [ ] Set up monitoring (UptimeRobot → `/health` endpoint)
- [ ] Create admin user in Supabase `users` table with `user_type = 'admin'`
- [ ] Test end-to-end OTP flow with real phone
- [ ] Verify PKR 1500 payment flow with admin account

---

## Health Check

```bash
curl https://api.zamzo.pk/health
```

Response includes: status, version, uptime, DB ping, all 12 routes, all 11 features.

Use this URL for:
- Load balancer health checks
- UptimeRobot / StatusCake monitoring
- Kubernetes liveness probe: `httpGet: path: /health`

---

*Built with care for Pakistan's drivers. Zero commission, always.*
