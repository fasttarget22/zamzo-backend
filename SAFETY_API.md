# Zamzo Safety & SOS API

Pakistan emergency numbers are always returned in SOS responses. The system alerts all connected admin sockets in real time via Socket.io.

---

## Emergency Numbers (Pakistan)

| Service | Number |
|---------|--------|
| Police | 15 |
| Ambulance / Rescue | 1122 |
| Women Helpline | 1099 |

---

## SOS

### POST /api/safety/sos

Triggers an emergency alert. Persists the event to the database and immediately emits `sos_triggered` to all admin sockets.

**Auth:** Bearer token (any user)

**Request**
```json
{
  "lat": 33.6844,
  "lng": 73.0479,
  "message": "Suspicious driver — need help"
}
```

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `lat` | number | ✅ | -90 to 90 |
| `lng` | number | ✅ | -180 to 180 |
| `message` | string | | Optional context message |

**Response**
```json
{
  "success": true,
  "message": "SOS alert sent",
  "emergency_numbers": {
    "police": "15",
    "ambulance": "1122",
    "rescue": "1122",
    "women_helpline": "1099"
  }
}
```

**Socket.io event — emitted to `admins` room**
```json
{
  "event": "sos_triggered",
  "payload": {
    "userId": "uuid",
    "lat": 33.6844,
    "lng": 73.0479,
    "message": null,
    "timestamp": "2026-06-10T14:30:00Z"
  }
}
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 400 | `INVALID_LOCATION` | lat/lng missing, wrong type, or out of range |
| 401 | — | No or invalid token |
| 500 | `SERVER_ERROR` | DB insert failed |

---

## Emergency Contacts

### GET /api/safety/contacts

Returns the current user's trusted emergency contacts, sorted by creation date (oldest first).

**Auth:** Bearer token

**Response**
```json
{
  "success": true,
  "contacts": [
    {
      "id": "uuid",
      "user_id": "uuid",
      "name": "Ali Hassan",
      "phone_number": "03001234567",
      "created_at": "2026-06-01T10:00:00Z"
    }
  ]
}
```

---

### POST /api/safety/contacts

Adds a trusted emergency contact. Maximum **5 contacts** per user.

**Auth:** Bearer token

**Request**
```json
{
  "name": "Ali Hassan",
  "phoneNumber": "03001234567"
}
```

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `name` | string | ✅ | 1–100 characters; whitespace trimmed |
| `phoneNumber` | string | ✅ | Pakistani mobile: `03XXXXXXXXX` or `+923XXXXXXXXX` |

**Response — 201 Created**
```json
{
  "success": true,
  "contact": {
    "id": "uuid",
    "user_id": "uuid",
    "name": "Ali Hassan",
    "phone_number": "03001234567",
    "created_at": "2026-06-10T10:00:00Z"
  }
}
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 400 | `INVALID_INPUT` | name missing/empty/too long, phoneNumber missing |
| 400 | `INVALID_PHONE` | phoneNumber not a valid Pakistani mobile number |
| 400 | `CONTACTS_LIMIT_REACHED` | Already has 5 contacts |
| 401 | — | No or invalid token |
| 500 | `SERVER_ERROR` | DB error |

---

### DELETE /api/safety/contacts/:id

Deletes a trusted contact. Only the owning user may delete their own contacts.

**Auth:** Bearer token

**Response**
```json
{ "success": true }
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 400 | `INVALID_INPUT` | `:id` is not a valid UUID |
| 401 | — | No or invalid token |
| 403 | `UNAUTHORIZED` | Contact belongs to another user |
| 404 | `CONTACT_NOT_FOUND` | Contact does not exist |
| 500 | `SERVER_ERROR` | DB error |

---

## Trip Sharing

### POST /api/safety/share-trip

Creates a 24-hour live-tracking link. The link can be shared with anyone (friend/family) so they can follow the trip.

**Auth:** Bearer token

**Request**
```json
{ "rideId": "uuid" }
```

`rideId` is optional. When omitted the share link is created without a specific ride association.

**Response**
```json
{
  "success": true,
  "share_link": "https://zamzo.pk/track/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4",
  "token": "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4",
  "expires_at": "2026-06-11T14:30:00Z"
}
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 400 | `INVALID_INPUT` | `rideId` provided but not a valid UUID |
| 401 | — | No or invalid token |
| 500 | `SERVER_ERROR` | DB error |

---

### GET /api/safety/share-trip/:token *(public — no auth)*

Fetches trip share info. Used by the tracking page at `zamzo.pk/track/:token`.

**Auth:** None required

**Response**
```json
{
  "success": true,
  "share": {
    "id": "uuid",
    "user_id": "uuid",
    "ride_id": "uuid or null",
    "token": "a1b2c3...",
    "expires_at": "2026-06-11T14:30:00Z",
    "created_at": "2026-06-10T14:30:00Z"
  }
}
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 404 | `LINK_NOT_FOUND` | Token not found |
| 410 | `LINK_EXPIRED` | Link was valid but has expired (> 24h old) |
| 500 | `SERVER_ERROR` | DB error |

---

## Masked Calls (Stub)

### POST /api/safety/masked-call

Placeholder endpoint. Will proxy calls through Twilio or a local provider to hide both parties' real phone numbers.

**Auth:** Bearer token

**Request**
```json
{ "targetUserId": "uuid" }
```

**Response**
```json
{
  "success": true,
  "message": "Masked call initiated",
  "note": "Telephony integration pending — will use Twilio or local provider"
}
```

---

## Admin Endpoints

### GET /api/admin/sos/alerts

Returns the 100 most recent SOS alerts for the admin safety dashboard.

**Auth:** Bearer token (admin)

**Response**
```json
{
  "success": true,
  "alerts": [
    {
      "id": "uuid",
      "user_id": "uuid",
      "lat": 33.6844,
      "lng": 73.0479,
      "message": null,
      "triggered_at": "2026-06-10T14:30:00Z"
    }
  ]
}
```

---

## Error Response Shape

```json
{
  "success": false,
  "error": "ERROR_CODE",
  "message": "Human-readable description"
}
```
