# Zamzo Authentication API

Base URL: `https://your-domain.com/api/auth`

---

## POST /api/auth/send-otp

Generates a 6-digit OTP and sends it to the given Pakistan phone number.
Rate limited to **5 requests per 24 hours** per phone number.

### Request

```json
{
  "phone_number": "03001234567"
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| phone_number | string | Yes | Pakistan format: `03XXXXXXXXX` or `+923XXXXXXXXX` |

### Response — 200 OK

```json
{
  "success": true,
  "otp_id": "550e8400-e29b-41d4-a716-446655440000",
  "message": "OTP sent to phone"
}
```

Use `otp_id` when calling `/verify-otp`. OTP is valid for **10 minutes**.

### Error Responses

| Status | error code | Cause |
|---|---|---|
| 400 | `INVALID_PHONE` | Missing, empty, or badly formatted phone number |
| 429 | `RATE_LIMIT_EXCEEDED` | More than 5 OTP requests in 24 hours |
| 500 | `SERVER_ERROR` | Database or internal failure |

```json
{
  "success": false,
  "error": "INVALID_PHONE",
  "message": "Use Pakistan format: 03XXXXXXXXX or +923XXXXXXXXX"
}
```

---

## POST /api/auth/verify-otp

Verifies the OTP code. On success, creates the user if they don't exist and returns a 30-day JWT.

### Request

```json
{
  "otp_id": "550e8400-e29b-41d4-a716-446655440000",
  "otp_code": "123456"
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| otp_id | string (UUID) | Yes | Returned by `/send-otp` |
| otp_code | string | Yes | Exactly 6 digits |

### Response — 200 OK

```json
{
  "success": true,
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user_id": "550e8400-e29b-41d4-a716-446655440001",
  "expires_in": "30d"
}
```

JWT payload contains: `userId`, `phoneNumber`, `userType`.

### Error Responses

| Status | error code | Cause |
|---|---|---|
| 400 | `INVALID_INPUT` | Missing otp_id or otp_code |
| 400 | `INVALID_OTP` | Code not 6 digits, wrong code, or otp_id not found |
| 401 | `OTP_EXPIRED` | OTP is older than 10 minutes |
| 429 | `ATTEMPTS_EXCEEDED` | 5 wrong attempts on this OTP |
| 500 | `SERVER_ERROR` | Database or internal failure |

---

## POST /api/auth/refresh-token

Issues a new 30-day JWT from an existing one (even if it has expired, within a 90-day grace window).

### Request

```json
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| token | string | Yes | Any JWT issued by Zamzo (expired OK if within 90 days) |

### Response — 200 OK

```json
{
  "success": true,
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "expires_in": "30d"
}
```

### Error Responses

| Status | error code | Cause |
|---|---|---|
| 401 | `INVALID_TOKEN` | Missing, malformed, or wrong signature |
| 401 | `TOKEN_EXPIRED` | Token was issued more than 90 days ago |
| 500 | `SERVER_ERROR` | Internal failure |

---

## Error Code Reference

| Code | Meaning |
|---|---|
| `INVALID_PHONE` | Phone number format is incorrect |
| `INVALID_OTP` | OTP code is wrong, missing, or not found |
| `OTP_EXPIRED` | OTP is older than 10 minutes |
| `INVALID_INPUT` | Required field missing or wrong type |
| `RATE_LIMIT_EXCEEDED` | Too many OTP requests (max 5 / 24h) |
| `ATTEMPTS_EXCEEDED` | Too many wrong OTP attempts (max 5) |
| `INVALID_TOKEN` | JWT signature invalid or malformed |
| `TOKEN_EXPIRED` | JWT issued more than 90 days ago |
| `SERVER_ERROR` | Internal error; retry later |

---

## Valid Phone Formats

| Format | Example | Valid |
|---|---|---|
| `03XXXXXXXXX` | `03001234567` | ✓ |
| `+923XXXXXXXXX` | `+923001234567` | ✓ |
| `0300-123-4567` | with dashes | ✗ |
| `0300 1234567` | with spaces | ✗ |

Supported prefixes: 030x, 031x, 032x, 033x, 034x, 035x, etc.
