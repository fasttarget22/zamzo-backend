const router = require("express").Router();
const { auth } = require("../middleware/auth");
const supabase = require("../config/supabase");

// Table: driver_locations (driver_id text PK, lat float8, lng float8, updated_at timestamptz)

// Haversine formula — returns straight-line distance in km between two coordinates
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

// Driver pushes their GPS position — upsert keeps only the latest coordinate per driver
router.post("/driver/update", auth, async (req, res) => {
  const { lat, lng } = req.body;

  const { error } = await supabase
    .from("driver_locations")
    .upsert(
      { driver_id: req.user.userId, lat, lng, updated_at: new Date().toISOString() },
      { onConflict: "driver_id" }
    );

  if (error) return res.status(500).json({ error: "Failed to update location" });

  // Any passenger tracking this driver receives the update in real time
  req.app.get("io").emit("driver_location_update", {
    driverId: req.user.userId,
    lat,
    lng,
  });

  res.json({ success: true });
});

// Find drivers active in the last 5 minutes within a radius (default 5 km)
// Query params: lat, lng, radiusKm (optional)
router.get("/nearby-drivers", auth, async (req, res) => {
  const { lat, lng, radiusKm = 5 } = req.query;

  if (!lat || !lng) {
    return res.status(400).json({ error: "lat and lng query params required" });
  }

  // Fetch all drivers that have sent a ping in the last 5 minutes
  const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();

  const { data: drivers, error } = await supabase
    .from("driver_locations")
    .select("*")
    .gte("updated_at", cutoff);

  if (error) return res.status(500).json({ error: "Failed to fetch drivers" });

  // Filter by distance in JS — replace with a PostGIS RPC call if the fleet grows large
  const nearby = drivers.filter(
    (d) =>
      haversineKm(parseFloat(lat), parseFloat(lng), d.lat, d.lng) <= parseFloat(radiusKm)
  );

  res.json({ success: true, drivers: nearby });
});

module.exports = router;
