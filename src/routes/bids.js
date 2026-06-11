const router = require("express").Router();
const { auth } = require("../middleware/auth");
const supabase = require("../config/supabase");

const BID_EXPIRY_MS = 30 * 1000;
const COUNTER_EXPIRY_MS = 30 * 1000;
const RATE_LIMIT_PER_HOUR = 100;
const MIN_PRICE_PKR = 50;
const MAX_PRICE_PKR = 5000;

function isValidPrice(v) {
  return typeof v === "number" && isFinite(v) && v >= MIN_PRICE_PKR && v <= MAX_PRICE_PKR;
}

function isValidEta(v) {
  return typeof v === "number" && isFinite(v) && Number.isInteger(v) && v >= 1 && v <= 60;
}

function isValidUUID(v) {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

// GET /api/bids/my-bids — driver's active/accepted bids
router.get("/my-bids", auth, async (req, res) => {
  try {
    const { data: bids, error } = await supabase
      .from("bids")
      .select("*")
      .eq("driver_id", req.user.userId)
      .in("status", ["active", "accepted"])
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch bids" });
    res.json({ success: true, bids: bids || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// ── POST /api/bids/submit ─────────────────────────────────────────────────────
router.post("/submit", auth, async (req, res) => {
  try {
    const { ride_id, offered_price, eta_minutes } = req.body || {};
    const driverId = req.user.userId;

    if (!isValidUUID(ride_id)) {
      return res.status(400).json({ success: false, error: "INVALID_BID", message: "ride_id must be a valid UUID" });
    }
    if (!isValidPrice(offered_price)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_BID",
        message: `offered_price must be a number between ${MIN_PRICE_PKR} and ${MAX_PRICE_PKR} PKR`,
      });
    }
    if (!isValidEta(eta_minutes)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_BID",
        message: "eta_minutes must be an integer between 1 and 60",
      });
    }

    const { data: ride, error: rideErr } = await supabase
      .from("rides")
      .select("id, passenger_uuid, status")
      .eq("id", ride_id)
      .single();

    if (rideErr || !ride) {
      return res.status(404).json({ success: false, error: "BID_NOT_FOUND", message: "Ride not found" });
    }
    if (ride.status !== "requested") {
      return res.status(409).json({ success: false, error: "RIDE_NOT_AVAILABLE", message: "Ride is no longer accepting bids" });
    }

    const { data: driver, error: driverErr } = await supabase
      .from("users")
      .select("id, name, rating, is_active, is_verified")
      .eq("id", driverId)
      .single();

    if (driverErr || !driver) {
      return res.status(404).json({ success: false, error: "INVALID_BID", message: "Driver not found" });
    }
    if (!driver.is_active) {
      return res.status(403).json({ success: false, error: "INVALID_BID", message: "Driver account is not active" });
    }
    if (!driver.is_verified) {
      return res.status(403).json({ success: false, error: "INVALID_BID", message: "Driver is not verified" });
    }

    // Rate limit: max 100 bids per driver per hour
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count: bidCount } = await supabase
      .from("bids")
      .select("id", { count: "exact", head: true })
      .eq("driver_id", driverId)
      .gte("created_at", hourAgo);

    if (bidCount >= RATE_LIMIT_PER_HOUR) {
      return res.status(429).json({ success: false, error: "RATE_LIMITED", message: "Max 100 bids per hour" });
    }

    // Duplicate check — allow re-bid only after rejection
    const { data: existingBid } = await supabase
      .from("bids")
      .select("id, status")
      .eq("ride_id", ride_id)
      .eq("driver_id", driverId)
      .single();

    if (existingBid && existingBid.status !== "rejected") {
      return res.status(409).json({ success: false, error: "DUPLICATE_BID", message: "You have already bid on this ride" });
    }

    const expiresAt = new Date(Date.now() + BID_EXPIRY_MS).toISOString();

    const { data: bid, error: insertErr } = await supabase
      .from("bids")
      .insert({ ride_id, driver_id: driverId, offered_price, eta_minutes, status: "active", expires_at: expiresAt })
      .select()
      .single();

    if (insertErr) {
      console.error("[BIDS] insert:", insertErr.message);
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to submit bid" });
    }

    req.app.get("joinUserToRide")(driverId, ride_id);

    req.app.get("io").to(`user_${ride.passenger_uuid}`).emit("bid_received", {
      ride_id,
      bid_id: bid.id,
      driver_id: driverId,
      driver_name: driver.name,
      driver_rating: driver.rating,
      offered_price,
      eta_minutes,
    });

    res.json({ success: true, bid_id: bid.id, expires_at: expiresAt });
  } catch (err) {
    console.error("[BIDS] submit:", err.message);
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// ── GET /api/bids/ride/:ride_id ───────────────────────────────────────────────
// Registered before /:bid_id routes — "ride" is a literal segment, no conflict.
router.get("/ride/:ride_id", auth, async (req, res) => {
  try {
    const { ride_id } = req.params;

    // Lazy expiration: mark overdue active bids before responding
    await supabase
      .from("bids")
      .update({ status: "expired" })
      .eq("ride_id", ride_id)
      .eq("status", "active")
      .lt("expires_at", new Date().toISOString());

    const { data: ride, error: rideErr } = await supabase
      .from("rides")
      .select("id, passenger_uuid")
      .eq("id", ride_id)
      .single();

    if (rideErr || !ride) {
      return res.status(404).json({ success: false, error: "BID_NOT_FOUND", message: "Ride not found" });
    }
    if (ride.passenger_uuid !== req.user.userId) {
      return res.status(403).json({ success: false, error: "UNAUTHORIZED", message: "Only the passenger can view bids" });
    }

    const { data: bids, error: bidsErr } = await supabase
      .from("bids")
      .select("id, driver_id, offered_price, eta_minutes, status, expires_at, users(name, rating)")
      .eq("ride_id", ride_id)
      .eq("status", "active")
      .order("offered_price", { ascending: true });

    if (bidsErr) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch bids" });
    }

    const result = (bids || []).map((b) => ({
      bid_id: b.id,
      driver_id: b.driver_id,
      driver_name: b.users?.name ?? null,
      driver_rating: b.users?.rating ?? null,
      offered_price: b.offered_price,
      eta_minutes: b.eta_minutes,
      status: b.status,
      expires_at: b.expires_at,
    }));

    res.json({ success: true, bids: result });
  } catch (err) {
    console.error("[BIDS] get-ride:", err.message);
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// ── POST /api/bids/counter/:counter_id/respond ────────────────────────────────
// Registered before /:bid_id routes — "counter" is a literal segment.
router.post("/counter/:counter_id/respond", auth, async (req, res) => {
  try {
    const { counter_id } = req.params;
    const { accept } = req.body || {};
    const driverId = req.user.userId;

    if (typeof accept !== "boolean") {
      return res.status(400).json({ success: false, error: "INVALID_BID", message: "accept must be a boolean" });
    }

    const { data: counter, error: counterErr } = await supabase
      .from("bid_history")
      .select("id, bid_id, ride_id, counter_price, counter_status, expires_at")
      .eq("id", counter_id)
      .single();

    if (counterErr || !counter) {
      return res.status(404).json({ success: false, error: "BID_NOT_FOUND", message: "Counter offer not found" });
    }
    if (counter.counter_status !== "pending") {
      return res.status(409).json({ success: false, error: "RIDE_NOT_AVAILABLE", message: "Counter offer already responded to" });
    }
    if (new Date(counter.expires_at) < new Date()) {
      return res.status(410).json({ success: false, error: "BID_EXPIRED", message: "Counter offer has expired" });
    }

    const { data: bid, error: bidErr } = await supabase
      .from("bids")
      .select("id, ride_id, driver_id, status")
      .eq("id", counter.bid_id)
      .single();

    if (bidErr || !bid) {
      return res.status(404).json({ success: false, error: "BID_NOT_FOUND", message: "Original bid not found" });
    }
    if (bid.driver_id !== driverId) {
      return res.status(403).json({ success: false, error: "UNAUTHORIZED", message: "You cannot respond to this counter offer" });
    }

    const now = new Date().toISOString();
    const io = req.app.get("io");

    if (accept) {
      await supabase
        .from("bid_history")
        .update({ counter_status: "accepted", responded_at: now })
        .eq("id", counter_id);

      await supabase
        .from("bids")
        .update({ status: "accepted", offered_price: counter.counter_price, accepted_at: now })
        .eq("id", bid.id);

      const { data: ride } = await supabase
        .from("rides")
        .update({ status: "accepted", driver_id: driverId, agreed_price: counter.counter_price })
        .eq("id", bid.ride_id)
        .select("id, passenger_uuid, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng")
        .single();

      await supabase
        .from("bids")
        .update({ status: "rejected", rejected_at: now })
        .eq("ride_id", bid.ride_id)
        .neq("id", bid.id)
        .eq("status", "active");

      io.to(`user_${driverId}`).emit("ride_accepted", {
        ride_id: bid.ride_id,
        passenger_id: ride?.passenger_uuid,
        pickup_lat: ride?.pickup_lat,
        pickup_lng: ride?.pickup_lng,
        dropoff_lat: ride?.dropoff_lat,
        dropoff_lng: ride?.dropoff_lng,
        agreed_price: counter.counter_price,
      });

      io.to(`user_${ride?.passenger_uuid}`).emit("counter_response", {
        counter_id,
        accepted: true,
      });

      return res.json({ success: true, accepted: true, ride_starts: true });
    }

    // Driver rejects counter
    await supabase
      .from("bid_history")
      .update({ counter_status: "rejected", responded_at: now })
      .eq("id", counter_id);

    const { data: ride } = await supabase
      .from("rides")
      .select("passenger_uuid")
      .eq("id", bid.ride_id)
      .single();

    io.to(`user_${ride?.passenger_uuid}`).emit("counter_response", {
      counter_id,
      accepted: false,
    });

    res.json({ success: true, accepted: false, ride_starts: false });
  } catch (err) {
    console.error("[BIDS] counter-respond:", err.message);
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// ── POST /api/bids/:bid_id/accept ─────────────────────────────────────────────
router.post("/:bid_id/accept", auth, async (req, res) => {
  try {
    const { bid_id } = req.params;
    const passengerId = req.user.userId;

    const { data: bid, error: bidErr } = await supabase
      .from("bids")
      .select("id, ride_id, driver_id, offered_price, status, expires_at")
      .eq("id", bid_id)
      .single();

    if (bidErr || !bid) {
      return res.status(404).json({ success: false, error: "BID_NOT_FOUND", message: "Bid not found" });
    }
    if (new Date(bid.expires_at) < new Date()) {
      return res.status(410).json({ success: false, error: "BID_EXPIRED", message: "Bid has expired" });
    }
    if (bid.status !== "active") {
      return res.status(409).json({ success: false, error: "RIDE_NOT_AVAILABLE", message: "Bid is no longer active" });
    }

    const { data: ride, error: rideErr } = await supabase
      .from("rides")
      .select("id, passenger_uuid, status, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng")
      .eq("id", bid.ride_id)
      .single();

    if (rideErr || !ride) {
      return res.status(404).json({ success: false, error: "BID_NOT_FOUND", message: "Ride not found" });
    }
    if (ride.passenger_uuid !== passengerId) {
      return res.status(403).json({ success: false, error: "UNAUTHORIZED", message: "Only the passenger can accept bids" });
    }
    if (ride.status !== "requested") {
      return res.status(409).json({ success: false, error: "RIDE_NOT_AVAILABLE", message: "Ride is no longer accepting bids" });
    }

    const now = new Date().toISOString();

    await supabase
      .from("bids")
      .update({ status: "accepted", accepted_at: now })
      .eq("id", bid_id);

    await supabase
      .from("rides")
      .update({ status: "accepted", driver_id: bid.driver_id, agreed_price: bid.offered_price })
      .eq("id", bid.ride_id);

    const { data: otherBids } = await supabase
      .from("bids")
      .update({ status: "rejected", rejected_at: now })
      .eq("ride_id", bid.ride_id)
      .neq("id", bid_id)
      .eq("status", "active")
      .select("driver_id");

    const io = req.app.get("io");

    io.to(`user_${bid.driver_id}`).emit("ride_accepted", {
      ride_id: bid.ride_id,
      passenger_id: passengerId,
      pickup_lat: ride.pickup_lat,
      pickup_lng: ride.pickup_lng,
      dropoff_lat: ride.dropoff_lat,
      dropoff_lng: ride.dropoff_lng,
      agreed_price: bid.offered_price,
    });

    for (const ob of otherBids || []) {
      io.to(`user_${ob.driver_id}`).emit("ride_lost", {
        ride_id: bid.ride_id,
        message: "Another driver was accepted",
      });
    }

    res.json({ success: true, ride_accepted: true, driver_id: bid.driver_id, agreed_price: bid.offered_price });
  } catch (err) {
    console.error("[BIDS] accept:", err.message);
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// ── POST /api/bids/:bid_id/counter ────────────────────────────────────────────
router.post("/:bid_id/counter", auth, async (req, res) => {
  try {
    const { bid_id } = req.params;
    const { counter_price } = req.body || {};
    const passengerId = req.user.userId;

    if (typeof counter_price !== "number" || !isFinite(counter_price) || counter_price <= 0) {
      return res.status(400).json({ success: false, error: "INVALID_BID", message: "counter_price must be a positive number" });
    }

    const { data: bid, error: bidErr } = await supabase
      .from("bids")
      .select("id, ride_id, driver_id, status, expires_at")
      .eq("id", bid_id)
      .single();

    if (bidErr || !bid) {
      return res.status(404).json({ success: false, error: "BID_NOT_FOUND", message: "Bid not found" });
    }
    if (new Date(bid.expires_at) < new Date()) {
      return res.status(410).json({ success: false, error: "BID_EXPIRED", message: "Bid has expired" });
    }
    if (bid.status !== "active") {
      return res.status(409).json({ success: false, error: "RIDE_NOT_AVAILABLE", message: "Bid is no longer active" });
    }

    const { data: ride, error: rideErr } = await supabase
      .from("rides")
      .select("id, passenger_uuid")
      .eq("id", bid.ride_id)
      .single();

    if (rideErr || !ride) {
      return res.status(404).json({ success: false, error: "BID_NOT_FOUND", message: "Ride not found" });
    }
    if (ride.passenger_uuid !== passengerId) {
      return res.status(403).json({ success: false, error: "UNAUTHORIZED", message: "Only the passenger can counter bids" });
    }

    const expiresAt = new Date(Date.now() + COUNTER_EXPIRY_MS).toISOString();

    const { data: counter, error: insertErr } = await supabase
      .from("bid_history")
      .insert({ bid_id, ride_id: bid.ride_id, counter_price, counter_status: "pending", expires_at: expiresAt })
      .select()
      .single();

    if (insertErr || !counter) {
      console.error("[BIDS] counter insert:", insertErr?.message);
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to create counter offer" });
    }

    req.app.get("io").to(`user_${bid.driver_id}`).emit("counter_offer", {
      bid_id,
      counter_price,
      expires_at: expiresAt,
    });

    res.json({ success: true, counter_id: counter.id, expires_at: expiresAt });
  } catch (err) {
    console.error("[BIDS] counter:", err.message);
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

module.exports = router;
