# Zamzo In-App Chat API

Real-time messaging between passenger and driver during an active ride. Messages are persisted to the database and delivered instantly via Socket.io room `ride_<rideId>`.

---

## Business Rules

| Rule | Detail |
|------|--------|
| Auth required | All endpoints require a valid Bearer token |
| Active rides only (send) | Can only send messages when ride status is `accepted` or `in_progress` |
| History readable anytime | GET history works for all statuses including `completed` |
| Participant-only | Only the ride's passenger or driver can send/read messages |
| Text validation | Must be a non-empty string; max 1000 characters; leading/trailing whitespace trimmed |
| Soft delete | Deleted messages are flagged `is_deleted = true`; not returned in history |
| Delete own only | Users can only delete their own messages |

---

## Endpoints

### POST /api/chat/:rideId — Send Message

**Auth:** Bearer token (passenger or driver)

**Request**
```json
{ "text": "I'm 2 minutes away!" }
```

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `text` | string | ✅ | 1–1000 chars; whitespace trimmed |

**Response — 201 Created**
```json
{
  "success": true,
  "message": {
    "id":          "uuid",
    "ride_id":     "uuid",
    "sender_uuid": "uuid",
    "text":        "I'm 2 minutes away!",
    "is_deleted":  false,
    "created_at":  "2026-06-10T12:00:00Z"
  }
}
```

**Socket.io — emitted to `ride_<rideId>`**
```json
{ "event": "new_message", "payload": { /* full message object */ } }
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 400 | `INVALID_INPUT` | `rideId` not a valid UUID, `text` missing/empty/too long/wrong type |
| 400 | `RIDE_NOT_ACTIVE` | Ride status is not `accepted` or `in_progress` |
| 401 | — | No or invalid token |
| 403 | `UNAUTHORIZED` | You are not a participant of this ride |
| 404 | `RIDE_NOT_FOUND` | Ride does not exist |
| 500 | `SERVER_ERROR` | DB insert failed |

---

### GET /api/chat/:rideId — Message History

Returns all non-deleted messages sorted oldest-first.

**Auth:** Bearer token (passenger or driver)

**Query params**

| Param | Default | Max | Notes |
|-------|---------|-----|-------|
| `limit` | 50 | 100 | Number of messages to return |
| `before` | — | — | ISO timestamp cursor; returns messages before this time |

**Response — 200**
```json
{
  "success":  true,
  "messages": [
    {
      "id":          "uuid",
      "ride_id":     "uuid",
      "sender_uuid": "uuid",
      "text":        "Hello!",
      "is_deleted":  false,
      "created_at":  "2026-06-10T11:55:00Z"
    }
  ],
  "count": 1
}
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 400 | `INVALID_INPUT` | `rideId` not a valid UUID |
| 401 | — | No or invalid token |
| 403 | `UNAUTHORIZED` | Not a participant |
| 404 | `RIDE_NOT_FOUND` | Ride does not exist |
| 500 | `SERVER_ERROR` | DB fetch failed |

---

### DELETE /api/chat/:rideId/messages/:messageId — Delete Own Message

Soft-deletes the message (sets `is_deleted = true`). Only the original sender may delete their message.

**Auth:** Bearer token

**Response — 200**
```json
{ "success": true }
```

**Socket.io — emitted to `ride_<rideId>`**
```json
{
  "event": "message_deleted",
  "payload": { "message_id": "uuid", "ride_id": "uuid" }
}
```

**Errors**

| HTTP | `error` | Reason |
|------|---------|--------|
| 400 | `INVALID_INPUT` | Invalid UUID in path |
| 401 | — | No or invalid token |
| 403 | `UNAUTHORIZED` | Not the message sender |
| 404 | `MESSAGE_NOT_FOUND` | Message not found or belongs to a different ride |
| 500 | `SERVER_ERROR` | DB update failed |

---

## Admin Endpoints

### GET /api/admin/chat/:rideId — Full Ride Chat History

Returns all messages (including from both parties, across all statuses) for admin auditing.

**Auth:** Bearer token (admin only)

**Response — 200**
```json
{
  "success":  true,
  "messages": [ /* all message objects */ ],
  "count":    12
}
```

---

## Socket.io Events

| Event | Room | Trigger |
|-------|------|---------|
| `new_message` | `ride_<rideId>` | Message sent |
| `message_deleted` | `ride_<rideId>` | Message soft-deleted |

### Joining the Ride Room

Clients should emit `join_ride` after connecting:
```javascript
socket.emit("join_ride", rideId);
```

Or connect while a ride is already active — `server.js` auto-joins users to their active ride rooms on reconnect.

---

## Error Response Shape

```json
{
  "success": false,
  "error":   "ERROR_CODE",
  "message": "Human-readable description"
}
```
