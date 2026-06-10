# Zamzo Payment API

Manual subscription system — Admin collects **PKR 1,500/month** from drivers in cash or by bank transfer, then records it here. No payment gateway.

---

## Business Rules

| Rule | Detail |
|------|--------|
| Free trial | 60 days, auto-created on first status check |
| Monthly fee | PKR 1,500 |
| Billing cycle | 30 days from payment date |
| Overdue | Trial expired or payment missed → `can_accept_requests: false` |
| Trial extension | Admin can reset the 60-day trial at any time |

---

## Driver Endpoints

### GET /api/payments/status

Returns the calling driver's subscription status.  
Auto-creates a 60-day free trial record if the driver has no record yet.

**Auth:** Bearer token (driver)

**Response — trial (first-time or active trial)**
```json
{
  "success": true,
  "payment": {
    "driver_id": "uuid",
    "in_free_trial": true,
    "free_trial_end_date": "2026-08-09T10:00:00Z",
    "payment_status": "trial",
    "outstanding_amount": 0,
    "can_accept_requests": true,
    "months_paid": 0,
    "status": "trial",
    "days_left_in_trial": 60,
    "monthly_fee_pkr": 1500
  }
}
```

**Response — active subscription**
```json
{
  "success": true,
  "payment": {
    "payment_status": "active",
    "in_free_trial": false,
    "outstanding_amount": 0,
    "last_payment_date": "2026-06-01",
    "next_payment_due_date": "2026-07-01",
    "months_paid": 1,
    "can_accept_requests": true,
    "status": "active",
    "days_left_in_trial": null,
    "monthly_fee_pkr": 1500
  }
}
```

**Response — overdue**
```json
{
  "success": true,
  "payment": {
    "payment_status": "overdue",
    "can_accept_requests": false,
    "outstanding_amount": 1500,
    "status": "overdue",
    "days_left_in_trial": null,
    "monthly_fee_pkr": 1500
  }
}
```

**Status values**

| Value | Meaning |
|-------|---------|
| `trial` | Free trial active |
| `active` | Paid and current |
| `pending` | Due soon (set manually by admin) |
| `overdue` | Trial expired or payment missed |

---

### GET /api/payments/history

Returns the calling driver's payment records, most recent first.

**Auth:** Bearer token (driver)

**Response**
```json
{
  "success": true,
  "payments": [
    {
      "id": "uuid",
      "driver_id": "uuid",
      "amount": 1500,
      "payment_date": "2026-06-01",
      "payment_method": "cash",
      "recorded_by": "admin-uuid",
      "notes": null,
      "created_at": "2026-06-01T14:30:00Z"
    }
  ]
}
```

---

## Admin Endpoints

All admin endpoints require a token with `userType: "admin"`.

### POST /api/admin/payment/record

Records a cash or bank transfer payment and marks the driver active for 30 days.

**Auth:** Bearer token (admin)

**Request**
```json
{
  "driverId": "driver-uuid",
  "amount": 1500,
  "paymentDate": "2026-06-01",
  "paymentMethod": "cash",
  "notes": "Collected at office"
}
```

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `driverId` | string | ✅ | Driver's UUID |
| `amount` | number | ✅ | Must be > 0 (PKR) |
| `paymentDate` | string | ✅ | ISO date string (YYYY-MM-DD) |
| `paymentMethod` | string | | Default: `"cash"` |
| `notes` | string | | Optional memo |

**Response**
```json
{
  "success": true,
  "message": "Payment recorded",
  "next_payment_due": "2026-07-01",
  "payment": {
    "driver_id": "uuid",
    "payment_status": "active",
    "can_accept_requests": true,
    "in_free_trial": false,
    "outstanding_amount": 0,
    "last_payment_date": "2026-06-01",
    "last_payment_method": "cash",
    "next_payment_due_date": "2026-07-01"
  }
}
```

**Error codes**

| HTTP | `error` | Reason |
|------|---------|--------|
| 400 | `INVALID_INPUT` | Missing/invalid field |
| 401 | — | No or invalid token |
| 403 | — | Not an admin |
| 500 | `SERVER_ERROR` | DB write failed |

---

### POST /api/admin/trial/regenerate

Extends or restores a driver's free trial by 60 days.

**Auth:** Bearer token (admin)

**Request**
```json
{ "driverId": "driver-uuid" }
```

**Response**
```json
{
  "success": true,
  "message": "Trial extended +60 days",
  "trial_ends_at": "2026-08-09T10:00:00Z",
  "payment": {
    "driver_id": "uuid",
    "in_free_trial": true,
    "payment_status": "trial",
    "can_accept_requests": true,
    "outstanding_amount": 0
  }
}
```

---

### GET /api/admin/payments/overdue

Returns drivers who cannot accept rides due to overdue payments.

**Auth:** Bearer token (admin)

**Response**
```json
{
  "success": true,
  "overdue_count": 2,
  "drivers": [
    {
      "driver_id": "uuid",
      "payment_status": "overdue",
      "outstanding_amount": 1500,
      "next_payment_due_date": "2026-05-01",
      "last_payment_date": null
    }
  ]
}
```

---

## Error Response Shape

All errors follow this shape:
```json
{
  "success": false,
  "error": "ERROR_CODE",
  "message": "Human-readable description"
}
```
