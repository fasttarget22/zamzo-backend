# Payments — Deployment Checklist

## 1. Run Migration

In **Supabase Dashboard → SQL Editor**, run `migrations/004_payments.sql`.

This migration is safe to re-run (uses `ADD COLUMN IF NOT EXISTS`).

**What it does:**
- Adds 9 columns to `drivers_payment` (trial dates, status, billing fields)
- Adds `payment_method` and `notes` to `payment_records`
- Creates 4 performance indexes
- Enables Row-Level Security on both tables
- Adds an `updated_at` trigger on `drivers_payment`

---

## 2. Verify Table Shape

After running the migration, confirm in Supabase Table Editor:

**`drivers_payment`** must have:
- `driver_id` (text PK)
- `in_free_trial` (bool, default true)
- `free_trial_end_date` (timestamptz)
- `payment_status` (text, check: trial/active/pending/overdue)
- `outstanding_amount` (numeric, default 0)
- `last_payment_date` (date)
- `last_payment_method` (text)
- `months_paid` (int, default 0)
- `next_payment_due_date` (date)
- `can_accept_requests` (bool, default true)
- `updated_at` (timestamptz)

**`payment_records`** must have:
- `id` (uuid PK)
- `driver_id` (text FK)
- `amount` (numeric)
- `payment_date` (date)
- `payment_method` (text, default 'cash')
- `recorded_by` (text FK, nullable)
- `notes` (text, nullable)
- `created_at` (timestamptz)

---

## 3. Register Routes in server.js

Confirm these lines exist in `server.js`:

```javascript
const paymentsRouter = require("./src/routes/payments");
const adminRouter    = require("./src/routes/admin");

app.use("/api/payments", paymentsRouter);
app.use("/api/admin",    adminRouter);
```

---

## 4. Test Locally

```bash
# Run the payment test suite
npx jest payments.test.js --verbose

# All 132 tests should pass
```

---

## 5. Admin Workflow

Since there is no payment gateway, the admin payment flow is:

1. Driver pays PKR 1,500 via cash/EasyPaisa/bank transfer
2. Admin opens the admin panel
3. Admin calls **POST /api/admin/payment/record** with the driver's ID, amount, and date
4. System marks driver as `active`, sets `next_payment_due_date` = 30 days later
5. Driver can now accept ride requests

**Trial expiry:** Happens automatically when the driver next calls `GET /api/payments/status`. The system detects the expired `free_trial_end_date` and updates the record to `overdue`.

---

## 6. Environment Variables

No new env vars required for this task. Existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` cover all DB access.

---

## 7. Smoke Test (Production)

After deploying, verify with a real admin token:

```bash
# Check a driver's status
curl -H "Authorization: Bearer <admin-token>" \
  https://your-api.com/api/admin/payments/overdue

# Should return { "success": true, "overdue_count": N, "drivers": [...] }
```
