# Zamzo Ratings API

Post-ride ratings let passengers rate their driver and drivers rate their passenger after every completed trip. Ratings update the recipient's public average score in real time via Socket.io.

---

## Business Rules

| Rule | Detail |
|------|--------|
| Only completed rides | Cannot rate a ride in any other status |
| Ownership required | Rater must be the passenger or driver of that ride |
| One rating per person per ride | Enforced at the app layer and via a DB unique constraint |
| No self-rating | Rater and ratee UUIDs must differ |
| Stars range | Integer 1–5 inclusive only (no floats, no strings) |
| Comment | Optional; max 500 characters; must be a string |
| Real-time notify | `new_rating` Socket.io event emitted to `user_<rateeId>` on success |

---

## Endpoints

### POST /api/ratings/submit

Submit a rating for a completed ride. Auth required.

**Auth:** Bearer token (passenger, driver, or admin)

**Request**
```json
{
  "rideId":  "uuid",
  "rateeId": "uuid",
  "stars":   5,
  "comment": "Great ride, very punctual"
}
```

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `rideId` | string (UUID) | ✅ | Ride being rated |
| `rateeId` | string (UUID) | ✅ | User being rated |
| `stars` | integer | ✅ | 1–5 inclusive |
| `comment` | string | | Optional; max 500 chars |

**Response — 200**
```json
{
  "success": true,
  "rating": {
    "id":         "uuid",
    "ride_id":    "uuid",
    "rater_id":   "uuid",
    "rater_type": "passenger",
    "ratee_id":   "uuid",
    "stars":      5,
    "comment":    "Great ride!",
    "created_at": "2026-06-10T12:00:00Z"
  }
}
```

**Socket.io — emitted to `user_<rateeId>`**
```json
{
  "event": "new_rating",
  "payload": {
    "rating_id":  "uuid",
    "stars":      5,
    "rater_type": "passenger",
    "ride_id":    "uuid"
  }
}
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 400 | `INVALID_INPUT` | `rideId` or `rateeId` not a valid UUID |
| 400 | `INVALID_STARS` | `stars` not an integer between 1 and 5 |
| 400 | `INVALID_INPUT` | `comment` not a string, or longer than 500 chars |
| 400 | `CANNOT_SELF_RATE` | `rateeId` equals your own userId |
| 400 | `RIDE_NOT_COMPLETED` | Ride status is not `completed` |
| 401 | — | No or invalid token |
| 403 | `UNAUTHORIZED` | You were not a passenger or driver on this ride |
| 404 | `RIDE_NOT_FOUND` | Ride does not exist |
| 409 | `ALREADY_RATED` | You have already rated this ride |
| 500 | `SERVER_ERROR` | DB insert failed |

---

### GET /api/ratings/user/:userId

Get all ratings received by a user and their computed average. **No auth required.**

**Response — 200**
```json
{
  "success":        true,
  "ratings": [
    {
      "id":         "uuid",
      "ride_id":    "uuid",
      "rater_id":   "uuid",
      "rater_type": "passenger",
      "ratee_id":   "uuid",
      "stars":      5,
      "comment":    "Great driver",
      "created_at": "2026-06-10T12:00:00Z"
    }
  ],
  "average_rating": 4.75,
  "total_ratings":  8
}
```

`average_rating` is `0` when no ratings exist. It is always rounded to at most 2 decimal places.

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 500 | `SERVER_ERROR` | DB fetch failed |

---

### GET /api/ratings/pending

List completed rides the authenticated user still needs to rate. Auth required.

**Auth:** Bearer token (passenger or driver)

**Response — 200**
```json
{
  "success": true,
  "pending_ratings": [
    {
      "id":           "uuid",
      "passenger_uuid": "uuid",
      "driver_id":    "uuid",
      "created_at":   "2026-06-10T10:00:00Z"
    }
  ],
  "count": 1
}
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 401 | — | No or invalid token |
| 500 | `SERVER_ERROR` | DB fetch failed |

---

## Admin Endpoints

### GET /api/admin/ratings

Returns the 50 most recent ratings across all users for the admin review dashboard.

**Auth:** Bearer token (admin only)

**Response — 200**
```json
{
  "success": true,
  "ratings": [
    {
      "id":         "uuid",
      "ride_id":    "uuid",
      "rater_id":   "uuid",
      "rater_type": "passenger",
      "ratee_id":   "uuid",
      "stars":      5,
      "comment":    null,
      "created_at": "2026-06-10T12:00:00Z"
    }
  ]
}
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 401 | — | No or invalid token |
| 403 | — | Not an admin |
| 500 | `SERVER_ERROR` | DB fetch failed |

---

## Error Response Shape

All errors follow the same shape:

```json
{
  "success": false,
  "error":   "ERROR_CODE",
  "message": "Human-readable description"
}
```
