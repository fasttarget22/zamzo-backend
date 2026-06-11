const router = require("express").Router();
const { auth } = require("../middleware/auth");
const supabase = require("../config/supabase");

const RIDE_RADIUS_KM = 5;
const RIDE_EXPIRY_MS = 5 * 60 * 1000;
const FARE_BASE_PKR = 100;
const FARE_PER_KM_PKR = 20;
const RATE_LIMIT_PER_HOUR = 10;
const MAX_CONCURRENT_RIDES = 3;
const AVG_SPEED_KMH = 30;

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isValidLat(v) {
  return typeof v === "number" && isFinite(v) && v >= -90 && v <= 90;
}
function isValidLng(v) {
  return typeof v === "number" && isFinite(v) && v >= -180 && v <= 180;
}

function estimateFare(distKm) {
  return Math.round(FARE_BASE_PKR + distKm * FARE_PER_KM_PKR);
}

// Emit ride_requested to every driver within RIDE_RADIUS_KM of the pickup
async function broadcastToNearbyDrivers(io, ride, pickupLat, pickupLng) {
  try {
    const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { data: drivers } = await supabase
      .from("driver_locations")
      .select("driver_id, lat, lng")
      .gte("updated_at", cutoff);

    for (const d of drivers || []) {
      if (haversineKm(pickupLat, pickupLng, d.lat, d.lng) <= RIDE_RADIUS_KM) {
        io.to(`user_${d.driver_id}`).emit("ride_requested", {
          ride_id: ride.id,
          pickup_lat: ride.pickup_lat,
          pickup_lng: ride.pickup_lng,
          dropoff_lat: ride.dropoff_lat,
          dropoff_lng: ride.dropoff_lng,
          estimated_fare: ride.estimated_fare,
        });
      }
    }
  } catch (err) {
    console.error("[RIDES] broadcast error:", err.message);
  }
}

// ── New Task-2 endpoints ───────────────────────────────────────────────────────

// POST /api/rides/request
router.post("/request", auth, async (req, res) => {
  try {
    const { pickup_lat, pickup_lng, dropoff_lat, dropoff_lng } = req.body || {};
    const passengerId = req.user.userId;

    if (!isValidLat(pickup_lat) || !isValidLat(dropoff_lat)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_COORDINATES",
        message: "Latitude must be a number between -90 and 90",
      });
    }
    if (!isValidLng(pickup_lng) || !isValidLng(dropoff_lng)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_COORDINATES",
        message: "Longitude must be a number between -180 and 180",
      });
    }

    const distKm = haversineKm(pickup_lat, pickup_lng, dropoff_lat, dropoff_lng);
    if (distKm < 0.05) {
      return res.status(400).json({
        success: false,
        error: "SAME_LOCATION",
        message: "Pickup and dropoff must be at least 50m apart",
      });
    }

    // Rate limit: max 10 ride requests in the last hour
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count: recentCount } = await supabase
      .from("rides")
      .select("id", { count: "exact", head: true })
      .eq("passenger_uuid", passengerId)
      .gte("created_at", hourAgo);

    if (recentCount >= RATE_LIMIT_PER_HOUR) {
      return res.status(429).json({
        success: false,
        error: "RATE_LIMIT_EXCEEDED",
        message: "Max 10 ride requests per hour",
      });
    }

    // Concurrent ride limit: max 3 active at once
    const { count: activeCount } = await supabase
      .from("rides")
      .select("id", { count: "exact", head: true })
      .eq("passenger_uuid", passengerId)
      .in("status", ["requested", "accepted", "in_progress"]);

    if (activeCount >= MAX_CONCURRENT_RIDES) {
      return res.status(429).json({
        success: false,
        error: "TOO_MANY_ACTIVE_RIDES",
        message: "Max 3 concurrent active rides",
      });
    }

    const estimatedFare = estimateFare(distKm);
    const expiresAt = new Date(Date.now() + RIDE_EXPIRY_MS).toISOString();

    const { data: ride, error } = await supabase
      .from("rides")
      .insert({
        passenger_uuid: passengerId,
        passenger_id: req.user.phoneNumber,
        pickup_location: JSON.stringify({ lat: pickup_lat, lng: pickup_lng }),
        dropoff_location: JSON.stringify({ lat: dropoff_lat, lng: dropoff_lng }),
        pickup_lat,
        pickup_lng,
        dropoff_lat,
        dropoff_lng,
        estimated_fare: estimatedFare,
        suggested_price: estimatedFare,
        status: "requested",
        expires_at: expiresAt,
      })
      .select()
      .single();

    if (error) {
      console.error("[RIDES] insert error:", error.message);
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to create ride",
      });
    }

    req.app.get("joinUserToRide")(passengerId, ride.id);
    await broadcastToNearbyDrivers(req.app.get("io"), ride, pickup_lat, pickup_lng);

    res.json({ success: true, ride_id: ride.id, estimated_fare: estimatedFare, expires_at: expiresAt });
  } catch (err) {
    console.error("[RIDES] request:", err.message);
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// Literal-path GET routes must be registered before /:id so Express matches them first
router.get("/active", auth, async (req, res) => {
  const column = req.user.userType === "driver" ? "accepted_driver_id" : "passenger_id";

  const { data: rides, error } = await supabase
    .from("rides")
    .select("*")
    .eq(column, req.user.userId)
    .in("status", ["waiting_bids", "in_progress"])
    .order("created_at", { ascending: false });

  if (error) return res.status(500).json({ error: "Failed to fetch rides" });
  res.json({ success: true, rides });
});

router.get("/history", auth, async (req, res) => {
  const column = req.user.userType === "driver" ? "accepted_driver_id" : "passenger_id";

  const { data: rides, error } = await supabase
    .from("rides")
    .select("*")
    .eq(column, req.user.userId)
    .in("status", ["completed", "cancelled"])
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) return res.status(500).json({ error: "Failed to fetch history" });
  res.json({ success: true, rides });
});

// GET /api/rides/available — open rides for drivers to bid on
router.get("/available", auth, async (req, res) => {
  try {
    const { data: rides, error } = await supabase
      .from("rides")
      .select("*")
      .eq("status", "requested")
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch rides" });
    res.json({ success: true, rides: rides || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/rides/mine — passenger's pending/active rides by passenger_uuid
router.get("/mine", auth, async (req, res) => {
  try {
    const { data: rides, error } = await supabase
      .from("rides")
      .select("*")
      .eq("passenger_uuid", req.user.userId)
      .in("status", ["requested", "accepted", "in_progress"])
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch rides" });
    res.json({ success: true, rides: rides || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/rides/:id/nearby-drivers
router.get("/:id/nearby-drivers", auth, async (req, res) => {
  try {
    const { data: ride, error } = await supabase
      .from("rides")
      .select("id, pickup_lat, pickup_lng, status")
      .eq("id", req.params.id)
      .single();

    if (error || !ride) {
      return res.status(404).json({ success: false, error: "NOT_FOUND", message: "Ride not found" });
    }
    if (ride.pickup_lat == null || ride.pickup_lng == null) {
      return res.status(400).json({
        success: false,
        error: "MISSING_LOCATION",
        message: "Ride has no pickup coordinates",
      });
    }

    const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { data: drivers, error: dErr } = await supabase
      .from("driver_locations")
      .select("driver_id, lat, lng, updated_at")
      .gte("updated_at", cutoff);

    if (dErr) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch drivers" });
    }

    const nearby = (drivers || [])
      .map((d) => ({
        driver_id: d.driver_id,
        current_lat: d.lat,
        current_lng: d.lng,
        distance_km: Math.round(haversineKm(ride.pickup_lat, ride.pickup_lng, d.lat, d.lng) * 100) / 100,
      }))
      .filter((d) => d.distance_km <= RIDE_RADIUS_KM)
      .sort((a, b) => a.distance_km - b.distance_km)
      .slice(0, 20)
      .map((d) => ({ ...d, eta_minutes: Math.ceil((d.distance_km / AVG_SPEED_KMH) * 60) }));

    res.json({ success: true, drivers: nearby });
  } catch (err) {
    console.error("[RIDES] nearby-drivers:", err.message);
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/rides/:id
router.get("/:id", auth, async (req, res) => {
  try {
    const { data: ride, error } = await supabase
      .from("rides")
      .select("*")
      .eq("id", req.params.id)
      .single();

    if (error || !ride) {
      return res.status(404).json({ success: false, error: "NOT_FOUND", message: "Ride not found" });
    }

    // Auto-expire stale requested rides
    if (ride.expires_at && new Date(ride.expires_at) < new Date() && ride.status === "requested") {
      await supabase
        .from("rides")
        .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
        .eq("id", req.params.id);
      return res.status(404).json({ success: false, error: "RIDE_EXPIRED", message: "Ride has expired" });
    }

    // Access control: passenger or assigned driver only
    const userId = req.user.userId;
    const isPassenger = ride.passenger_uuid === userId;
    const isDriver =
      ride.driver_id === req.user.phoneNumber ||
      ride.accepted_driver_id === req.user.phoneNumber;

    if (!isPassenger && !isDriver) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "Access denied" });
    }

    res.json({
      success: true,
      ride_id: ride.id,
      passenger_id: ride.passenger_uuid || ride.passenger_id,
      pickup_lat: ride.pickup_lat,
      pickup_lng: ride.pickup_lng,
      dropoff_lat: ride.dropoff_lat,
      dropoff_lng: ride.dropoff_lng,
      status: ride.status,
      estimated_fare: ride.estimated_fare,
      created_at: ride.created_at,
      expires_at: ride.expires_at,
    });
  } catch (err) {
    console.error("[RIDES] get:", err.message);
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// DELETE /api/rides/:id
router.delete("/:id", auth, async (req, res) => {
  try {
    const { data: ride, error } = await supabase
      .from("rides")
      .select("id, passenger_uuid, status")
      .eq("id", req.params.id)
      .single();

    if (error || !ride) {
      return res.status(404).json({ success: false, error: "NOT_FOUND", message: "Ride not found" });
    }

    if (ride.passenger_uuid !== req.user.userId) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "Only the passenger can cancel this ride" });
    }

    if (ride.status === "cancelled") {
      return res.status(400).json({ success: false, error: "ALREADY_CANCELLED", message: "Ride is already cancelled" });
    }
    if (ride.status === "completed") {
      return res.status(400).json({ success: false, error: "RIDE_COMPLETED", message: "Cannot cancel a completed ride" });
    }
    if (ride.status === "in_progress") {
      return res.status(400).json({ success: false, error: "RIDE_IN_PROGRESS", message: "Cannot cancel a ride in progress" });
    }

    await supabase
      .from("rides")
      .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
      .eq("id", req.params.id);

    req.app.get("io").to(`ride_${req.params.id}`).emit("ride_cancelled", {
      ride_id: req.params.id,
      cancelled_by: "passenger",
    });

    res.json({ success: true, message: "Ride cancelled" });
  } catch (err) {
    console.error("[RIDES] cancel:", err.message);
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// ── Existing endpoints (preserved) ────────────────────────────────────────────

router.post("/create", auth, async (req, res) => {
  const { pickupLocation, dropoffLocation, suggestedPrice } = req.body;

  const { data: ride, error } = await supabase
    .from("rides")
    .insert({
      passenger_id: req.user.userId,
      pickup_location: pickupLocation,
      dropoff_location: dropoffLocation,
      passenger_suggested_price: suggestedPrice,
      status: "waiting_bids",
    })
    .select()
    .single();

  if (error) {
    console.error("Create ride error:", error.message);
    return res.status(500).json({ error: "Failed to create ride" });
  }

  req.app.get("joinUserToRide")(req.user.userId, ride.id);
  req.app.get("io").emit("new_ride_request", ride);
  res.json({ success: true, ride });
});

router.put("/:id/cancel", auth, async (req, res) => {
  const { data: ride, error } = await supabase
    .from("rides")
    .update({ status: "cancelled" })
    .eq("id", req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: "Failed to cancel ride" });

  req.app.get("io").to(`ride_${ride.id}`).emit("ride_cancelled", { rideId: ride.id });
  res.json({ success: true, ride });
});

router.put("/:id/complete", auth, async (req, res) => {
  const { data: ride, error } = await supabase
    .from("rides")
    .update({ status: "completed", accepted_price: req.body.finalPrice })
    .eq("id", req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: "Failed to complete ride" });

  req.app.get("io").to(`ride_${ride.id}`).emit("ride_completed", ride);
  res.json({ success: true, ride });
});

module.exports = router;
module.exports.haversineKm = haversineKm;
module.exports.estimateFare = estimateFare;
