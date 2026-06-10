const router = require("express").Router();
const { auth } = require("../middleware/auth");
const supabase = require("../config/supabase");
const crypto = require("crypto");

const MAX_CONTACTS = 5;
const SHARE_LINK_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const PHONE_REGEX = /^(\+92|0)3[0-9]{9}$/;
const EMERGENCY_NUMBERS = {
  police: "15",
  ambulance: "1122",
  rescue: "1122",
  women_helpline: "1099",
};

function isValidCoord(lat, lng) {
  return (
    typeof lat === "number" && isFinite(lat) && lat >= -90 && lat <= 90 &&
    typeof lng === "number" && isFinite(lng) && lng >= -180 && lng <= 180
  );
}

function isValidUUID(v) {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

// POST /api/safety/sos — persist alert, notify all connected admins via Socket.io
router.post("/sos", auth, async (req, res) => {
  try {
    const { lat, lng, message } = req.body || {};

    if (!isValidCoord(lat, lng)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_LOCATION",
        message: "lat and lng must be valid numbers within coordinate range",
      });
    }

    const { error: insertErr } = await supabase.from("sos_alerts").insert({
      user_id: req.user.userId,
      lat,
      lng,
      message: message || null,
      triggered_at: new Date().toISOString(),
    });

    if (insertErr) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to save SOS alert" });
    }

    req.app.get("io")?.to("admins").emit("sos_triggered", {
      userId: req.user.userId,
      lat,
      lng,
      message: message || null,
      timestamp: new Date().toISOString(),
    });

    res.json({
      success: true,
      message: "SOS alert sent",
      emergency_numbers: EMERGENCY_NUMBERS,
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/safety/contacts — list the current user's trusted emergency contacts
router.get("/contacts", auth, async (req, res) => {
  try {
    const { data: contacts, error } = await supabase
      .from("trusted_contacts")
      .select("*")
      .eq("user_id", req.user.userId)
      .order("created_at", { ascending: true });

    if (error) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch contacts" });
    }

    res.json({ success: true, contacts: contacts || [] });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// POST /api/safety/contacts — add a trusted emergency contact (max 5 per user)
router.post("/contacts", auth, async (req, res) => {
  try {
    const { name, phoneNumber } = req.body || {};

    if (!name || typeof name !== "string" || name.trim().length === 0) {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "name is required" });
    }
    if (name.trim().length > 100) {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "name must be 100 characters or fewer" });
    }
    if (!phoneNumber || typeof phoneNumber !== "string") {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "phoneNumber is required" });
    }
    if (!PHONE_REGEX.test(phoneNumber)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_PHONE",
        message: "phoneNumber must be a valid Pakistani mobile number (e.g. 03001234567 or +923001234567)",
      });
    }

    const { count, error: countErr } = await supabase
      .from("trusted_contacts")
      .select("*", { count: "exact", head: true })
      .eq("user_id", req.user.userId);

    if (countErr) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to check contacts count" });
    }
    if (count >= MAX_CONTACTS) {
      return res.status(400).json({
        success: false,
        error: "CONTACTS_LIMIT_REACHED",
        message: `You can have at most ${MAX_CONTACTS} emergency contacts`,
        limit: MAX_CONTACTS,
      });
    }

    const { data: contact, error: insertErr } = await supabase
      .from("trusted_contacts")
      .insert({ user_id: req.user.userId, name: name.trim(), phone_number: phoneNumber })
      .select()
      .single();

    if (insertErr) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to add contact" });
    }

    res.status(201).json({ success: true, contact });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// DELETE /api/safety/contacts/:id — delete a contact; only the owning user may delete
router.delete("/contacts/:id", auth, async (req, res) => {
  try {
    if (!isValidUUID(req.params.id)) {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "Invalid contact ID" });
    }

    const { data: contact, error: fetchErr } = await supabase
      .from("trusted_contacts")
      .select("id, user_id")
      .eq("id", req.params.id)
      .single();

    if (fetchErr || !contact) {
      return res.status(404).json({ success: false, error: "CONTACT_NOT_FOUND", message: "Contact not found" });
    }
    if (contact.user_id !== req.user.userId) {
      return res.status(403).json({ success: false, error: "UNAUTHORIZED", message: "Cannot delete another user's contact" });
    }

    const { error: deleteErr } = await supabase
      .from("trusted_contacts")
      .delete()
      .eq("id", req.params.id);

    if (deleteErr) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to delete contact" });
    }

    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// POST /api/safety/share-trip — create a 24-hour live-tracking link for the current trip
router.post("/share-trip", auth, async (req, res) => {
  try {
    const { rideId } = req.body || {};

    if (rideId !== undefined && rideId !== null && !isValidUUID(rideId)) {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "rideId must be a valid UUID" });
    }

    const token = crypto.randomBytes(16).toString("hex");
    const expiresAt = new Date(Date.now() + SHARE_LINK_TTL_MS);

    const { error } = await supabase.from("trip_shares").insert({
      user_id: req.user.userId,
      ride_id: rideId || null,
      token,
      expires_at: expiresAt.toISOString(),
    });

    if (error) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to create share link" });
    }

    res.json({
      success: true,
      share_link: `https://zamzo.pk/track/${token}`,
      token,
      expires_at: expiresAt.toISOString(),
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/safety/share-trip/:token — public; returns trip info if link is valid and not expired
router.get("/share-trip/:token", async (req, res) => {
  try {
    const { data: share, error } = await supabase
      .from("trip_shares")
      .select("*")
      .eq("token", req.params.token)
      .single();

    if (error || !share) {
      return res.status(404).json({ success: false, error: "LINK_NOT_FOUND", message: "Share link not found" });
    }
    if (new Date(share.expires_at) < new Date()) {
      return res.status(410).json({ success: false, error: "LINK_EXPIRED", message: "This share link has expired" });
    }

    res.json({ success: true, share });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// POST /api/safety/masked-call — stub; integrate Twilio or local telephony provider
router.post("/masked-call", auth, (req, res) => {
  const { targetUserId } = req.body || {};

  if (!targetUserId || !isValidUUID(targetUserId)) {
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "targetUserId (UUID) is required" });
  }

  res.json({
    success: true,
    message: "Masked call initiated",
    note: "Telephony integration pending — will use Twilio or local provider",
  });
});

module.exports = router;
