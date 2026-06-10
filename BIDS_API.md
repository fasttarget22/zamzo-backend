# Zamzo Bidding API

Real-time driver bidding for ride requests. Drivers submit price offers; passengers accept, reject, or counter. Zero commission — drivers keep 100%.

**Base URL:** `/api/bids`  
**Auth:** All endpoints require `Authorization: Bearer <JWT>`

---

## Endpoints

### POST /api/bids/submit

Driver submits a bid on a ride.

**Auth:** Driver JWT required  
**Rate limit:** 100 bids per driver per hour

**Request body:**
```json
{
  "ride_id":       "uuid",
  "offered_price": 350,
  "eta_minutes":   5
}
```

| Field | Type | Constraints |
|---|---|---|
| `ride_id` | UUID string | Must be a valid UUID |
| `offered_price` | number | 50–5000 PKR (inclusive) |
| `eta_minutes` | integer | 1–60 (inclusive) |

**Success (200):**
```json
{
  "success":    true,
  "bid_id":     "ffff0000-...",
  "expires_at": "2026-06-10T12:00:30.000Z"
}
```

**WebSocket event emitted** → passenger's room `user_{passenger_uuid}`:
```json
{
  "event":         "bid_received",
  "ride_id":       "uuid",
  "bid_id":        "uuid",
  "driver_id":     "uuid",
  "driver_name":   "Ahmed",
  "driver_rating": 4.8,
  "offered_price": 350,
  "eta_minutes":   5
}
```

**Error responses:**

| Status | `error` code | Reason |
|---|---|---|
| 400 | `MISSING_FIELDS` | ride_id, offered_price, or eta_minutes absent |
| 400 | `INVALID_RIDE_ID` | ride_id is not a valid UUID |
| 400 | `INVALID_PRICE` | offered_price outside 50–5000 PKR |
| 400 | `INVALID_ETA` | eta_minutes not an integer in 1–60 |
| 401 | — | Missing or invalid JWT |
| 403 | `DRIVER_ONLY` | Caller is not a driver |
| 403 | `DRIVER_NOT_ACTIVE` | Driver account inactive or unverified |
| 404 | `RIDE_NOT_FOUND` | Ride does not exist |
| 409 | `RIDE_NOT_AVAILABLE` | Ride is not in `requested` status |
| 409 | `DUPLICATE_BID` | Driver already has an active or accepted bid on this ride |
| 429 | `RATE_LIMIT_EXCEEDED` | More than 100 bids in the past hour |
| 500 | `SERVER_ERROR` | Database error |

---

### GET /api/bids/ride/:ride_id

Passenger views all active (non-expired) bids on their ride, sorted by price ascending.

**Auth:** Any JWT  
**Bid expiry:** Bids older than 30 seconds are lazily marked `expired` before the list is returned.

**Success (200):**
```json
{
  "success": true,
  "bids": [
    {
      "bid_id":        "uuid",
      "driver_id":     "uuid",
      "driver_name":   "Ahmed",
      "driver_rating": 4.8,
      "offered_price": 350,
      "eta_minutes":   5,
      "status":        "active",
      "expires_at":    "2026-06-10T12:00:30.000Z"
    }
  ]
}
```

**Error responses:**

| Status | `error` code | Reason |
|---|---|---|
| 400 | `INVALID_RIDE_ID` | ride_id path param is not a valid UUID |
| 401 | — | Missing or invalid JWT |
| 404 | `RIDE_NOT_FOUND` | Ride does not exist |
| 500 | `SERVER_ERROR` | Database error |

---

### POST /api/bids/:bid_id/accept

Passenger accepts a driver's bid, closing the ride to further bidding.

**Auth:** Passenger JWT required

**Success (200):**
```json
{
  "success":      true,
  "ride_accepted": true,
  "driver_id":    "uuid",
  "agreed_price": 350
}
```

**WebSocket events emitted:**

- → accepted driver's room `user_{driver_id}`:
  ```json
  {
    "event":       "ride_accepted",
    "ride_id":     "uuid",
    "passenger_id":"uuid",
    "pickup_lat":  33.6844,
    "pickup_lng":  73.0479,
    "dropoff_lat": 33.7294,
    "dropoff_lng": 73.0931,
    "agreed_price":350
  }
  ```
- → each other bidding driver's room `user_{other_driver_id}`:
  ```json
  {
    "event":   "ride_lost",
    "ride_id": "uuid",
    "message": "Another driver was accepted"
  }
  ```

**Error responses:**

| Status | `error` code | Reason |
|---|---|---|
| 400 | `INVALID_BID_ID` | bid_id path param is not a valid UUID |
| 401 | — | Missing or invalid JWT |
| 403 | `PASSENGER_ONLY` | Caller is not a passenger |
| 403 | `FORBIDDEN` | Ride does not belong to this passenger |
| 404 | `BID_NOT_FOUND` | Bid does not exist |
| 404 | `RIDE_NOT_FOUND` | Ride does not exist |
| 409 | `RIDE_NOT_AVAILABLE` | Ride is not in `requested` status |
| 410 | `BID_EXPIRED` | Bid's 30-second window has elapsed |
| 410 | `BID_NOT_ACTIVE` | Bid is not in `active` status |
| 500 | `SERVER_ERROR` | Database error |

---

### POST /api/bids/:bid_id/counter

Passenger counters a driver's bid with a different price.

**Auth:** Passenger JWT required

**Request body:**
```json
{
  "counter_price": 300
}
```

| Field | Type | Constraints |
|---|---|---|
| `counter_price` | number | 50–5000 PKR (inclusive) |

**Success (200):**
```json
{
  "success":    true,
  "counter_id": "uuid",
  "expires_at": "2026-06-10T12:00:30.000Z"
}
```

**WebSocket event emitted** → driver's room `user_{driver_id}`:
```json
{
  "event":         "counter_offer",
  "bid_id":        "uuid",
  "counter_price": 300,
  "expires_at":    "2026-06-10T12:00:30.000Z"
}
```

**Error responses:**

| Status | `error` code | Reason |
|---|---|---|
| 400 | `INVALID_BID_ID` | bid_id is not a valid UUID |
| 400 | `MISSING_COUNTER_PRICE` | counter_price absent |
| 400 | `INVALID_COUNTER_PRICE` | counter_price outside 50–5000 PKR |
| 401 | — | Missing or invalid JWT |
| 403 | `PASSENGER_ONLY` | Caller is not a passenger |
| 403 | `FORBIDDEN` | Ride does not belong to this passenger |
| 404 | `BID_NOT_FOUND` | Bid does not exist |
| 404 | `RIDE_NOT_FOUND` | Ride does not exist |
| 409 | `RIDE_NOT_AVAILABLE` | Ride is not in `requested` status |
| 410 | `BID_EXPIRED` | Bid's 30-second window has elapsed |
| 410 | `BID_NOT_ACTIVE` | Bid is not in `active` status |
| 500 | `SERVER_ERROR` | Database error |

---

### POST /api/bids/counter/:counter_id/respond

Driver accepts or rejects a passenger's counter offer.

**Auth:** Driver JWT required

**Request body:**
```json
{
  "accept": true
}
```

| Field | Type | Description |
|---|---|---|
| `accept` | boolean | `true` to accept, `false` to reject |

**Success — accept (200):**
```json
{
  "success":      true,
  "ride_accepted": true,
  "driver_id":    "uuid",
  "agreed_price": 300
}
```

**Success — reject (200):**
```json
{
  "success":  true,
  "accepted": false
}
```

**WebSocket events emitted (on accept):** same as `POST /accept` above.

**WebSocket event emitted (on reject)** → passenger's room `user_{passenger_uuid}`:
```json
{
  "event":      "counter_response",
  "counter_id": "uuid",
  "accepted":   false
}
```

**Error responses:**

| Status | `error` code | Reason |
|---|---|---|
| 400 | `INVALID_COUNTER_ID` | counter_id is not a valid UUID |
| 400 | `MISSING_ACCEPT` | accept field absent |
| 401 | — | Missing or invalid JWT |
| 403 | `DRIVER_ONLY` | Caller is not a driver |
| 403 | `FORBIDDEN` | Counter does not belong to this driver |
| 404 | `COUNTER_NOT_FOUND` | Counter offer does not exist |
| 410 | `COUNTER_EXPIRED` | Counter's 30-second window has elapsed |
| 410 | `COUNTER_NOT_PENDING` | Counter is not in `pending` status |
| 500 | `SERVER_ERROR` | Database error |

---

## Bid Lifecycle

```
Ride status: requested
        │
        ▼
Driver submits bid (status: active, expires in 30s)
        │
        ├─ Passenger accepts → bid: accepted, ride: accepted
        │                    → other bids: rejected
        │
        ├─ Passenger counters → bid: countered, counter: pending (expires in 30s)
        │         │
        │         ├─ Driver accepts counter → bid: accepted, ride: accepted
        │         └─ Driver rejects counter → counter: rejected (bid stays active)
        │
        ├─ 30s elapsed → bid: expired (lazy, on next GET)
        └─ Ride cancelled → bids cascade-deleted
```

## WebSocket Rooms

Clients must join `user_{userId}` after authenticating. The server handles room assignment on socket connect.

| Room | Event | Recipient |
|---|---|---|
| `user_{passenger_uuid}` | `bid_received` | Passenger sees new driver bids |
| `user_{driver_id}` | `ride_accepted` | Driver gets pickup instructions |
| `user_{other_driver}` | `ride_lost` | Losing drivers are notified |
| `user_{driver_id}` | `counter_offer` | Driver sees passenger counter |
| `user_{passenger_uuid}` | `counter_response` | Passenger sees driver's counter decision |

## Price Constraints

| Parameter | Min (PKR) | Max (PKR) |
|---|---|---|
| `offered_price` | 50 | 5,000 |
| `counter_price` | 50 | 5,000 |

## Expiry

| Object | TTL |
|---|---|
| Bid | 30 seconds from submission |
| Counter offer | 30 seconds from submission |

Expiry is **lazy**: bids are marked `expired` the next time `GET /ride/:ride_id` is called. There is no background worker requirement.
