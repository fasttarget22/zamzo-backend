# Zamzo Ride Request API

Base URL: `https://your-domain.com/api/rides`

All endpoints require `Authorization: Bearer <jwt_token>`.

---

## POST /api/rides/request

Passenger creates a new ride request. Notifies nearby drivers via WebSocket. Expires after **5 minutes**.

### Request

```json
{
  "pickup_lat": 33.6844,
  "pickup_lng": 73.0479,
  "dropoff_lat": 33.7294,
  "dropoff_lng": 73.0931
}
```

| Field | Type | Required | Constraints |
|---|---|---|---|
| pickup_lat | number | Yes | -90 to 90 |
| pickup_lng | number | Yes | -180 to 180 |
| dropoff_lat | number | Yes | -90 to 90 |
| dropoff_lng | number | Yes | -180 to 180 |

Pickup and dropoff must be at least **50 metres apart**.

### Response — 200 OK

```json
{
  "success": true,
  "ride_id": "dddd0000-0000-0000-0000-000000000004",
  "estimated_fare": 220,
  "expires_at": "2026-06-10T09:15:00.000Z"
}
```

Fare formula: `PKR 100 (base) + PKR 20 × distance_km` (rounded to integer).

### Error Responses

| Status | error | Cause |
|---|---|---|
| 400 | `INVALID_COORDINATES` | Lat/lng out of range or wrong type |
| 400 | `SAME_LOCATION` | Pickup and dropoff < 50m apart |
| 429 | `RATE_LIMIT_EXCEEDED` | > 10 requests in last hour |
| 429 | `TOO_MANY_ACTIVE_RIDES` | ≥ 3 active rides already |
| 500 | `SERVER_ERROR` | DB failure |

---

## GET /api/rides/:id

Returns details for a specific ride. Only the **passenger** or **assigned driver** may view.

### Response — 200 OK

```json
{
  "success": true,
  "ride_id": "dddd0000-0000-0000-0000-000000000004",
  "passenger_id": "aaaa0000-0000-0000-0000-000000000001",
  "pickup_lat": 33.6844,
  "pickup_lng": 73.0479,
  "dropoff_lat": 33.7294,
  "dropoff_lng": 73.0931,
  "status": "requested",
  "estimated_fare": 220,
  "created_at": "2026-06-10T09:10:00.000Z",
  "expires_at": "2026-06-10T09:15:00.000Z"
}
```

`status` values: `requested` → `accepted` → `in_progress` → `completed` / `cancelled`

### Error Responses

| Status | error | Cause |
|---|---|---|
| 403 | `FORBIDDEN` | Caller is neither passenger nor driver |
| 404 | `NOT_FOUND` | Ride does not exist |
| 404 | `RIDE_EXPIRED` | Requested ride passed 5-min window (auto-cancelled) |

---

## DELETE /api/rides/:id

Passenger cancels their own ride. Only callable in `requested` or `accepted` status.

### Response — 200 OK

```json
{ "success": true, "message": "Ride cancelled" }
```

### Error Responses

| Status | error | Cause |
|---|---|---|
| 400 | `ALREADY_CANCELLED` | Ride already cancelled |
| 400 | `RIDE_COMPLETED` | Cannot cancel completed ride |
| 400 | `RIDE_IN_PROGRESS` | Cannot cancel in-progress ride |
| 403 | `FORBIDDEN` | Caller is not the passenger |
| 404 | `NOT_FOUND` | Ride does not exist |

---

## GET /api/rides/:id/nearby-drivers

Returns active drivers (location updated in last 5 minutes) within **5 km** of the pickup point. Sorted by distance, max **20** results.

### Response — 200 OK

```json
{
  "success": true,
  "drivers": [
    {
      "driver_id": "cccc0000-0000-0000-0000-000000000003",
      "distance_km": 1.23,
      "current_lat": 33.6900,
      "current_lng": 73.0530,
      "eta_minutes": 3
    }
  ]
}
```

ETA formula: `ceil(distance_km / 30km/h × 60)` minutes.

---

## WebSocket Events

### `ride_requested` → emitted to all drivers within 5 km

```json
{
  "ride_id": "...",
  "pickup_lat": 33.6844,
  "pickup_lng": 73.0479,
  "dropoff_lat": 33.7294,
  "dropoff_lng": 73.0931,
  "estimated_fare": 220
}
```

### `ride_cancelled` → emitted to ride room `ride_{id}`

```json
{ "ride_id": "...", "cancelled_by": "passenger" }
```

---

## Fare Reference

| Distance | Estimated Fare |
|---|---|
| 1 km | PKR 120 |
| 5 km | PKR 200 |
| 10 km | PKR 300 |
| 20 km | PKR 500 |
| 50 km | PKR 1,100 |
