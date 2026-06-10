const router = require("express").Router();
const { auth } = require("../middleware/auth");
const supabase = require("../config/supabase");

// Tables: share_rides (id uuid PK, driver_id text, origin jsonb, destination jsonb,
//                      departure_time timestamptz, total_seats int, available_seats int,
//                      price_per_seat numeric, status text, created_at timestamptz)
//         share_ride_passengers (id uuid PK, share_ride_id uuid, passenger_id text,
//                                status text, created_at timestamptz)
// status values (share_rides): open | full | completed | cancelled

// Search available shared rides for a given date
// Body: { origin, destination, date (ISO string, optional — defaults to today) }
router.post("/search", auth, async (req, res) => {
  const { date } = req.body;

  const dayStart = new Date(date || Date.now());
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const { data: rides, error } = await supabase
    .from("share_rides")
    .select("*")
    .eq("status", "open")
    .gt("available_seats", 0)
    .gte("departure_time", dayStart.toISOString())
    .lt("departure_time", dayEnd.toISOString())
    .order("departure_time", { ascending: true });

  if (error) return res.status(500).json({ error: "Failed to search rides" });

  res.json({ success: true, rides });
});

// Driver creates a shared ride offering
router.post("/create", auth, async (req, res) => {
  const { origin, destination, departureTime, totalSeats, pricePerSeat } = req.body;

  const { data: ride, error } = await supabase
    .from("share_rides")
    .insert({
      driver_id: req.user.userId,
      origin,
      destination,
      departure_time: departureTime,
      total_seats: totalSeats,
      available_seats: totalSeats,
      price_per_seat: pricePerSeat,
      status: "open",
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: "Failed to create shared ride" });

  res.json({ success: true, ride });
});

// Passenger joins a shared ride — checks seat availability and decrements the count
router.post("/:id/join", auth, async (req, res) => {
  const { data: ride, error: fetchError } = await supabase
    .from("share_rides")
    .select("*")
    .eq("id", req.params.id)
    .single();

  if (fetchError || !ride) return res.status(404).json({ error: "Ride not found" });
  if (ride.available_seats <= 0) return res.status(400).json({ error: "No seats available" });

  // Record the passenger and decrement seats in parallel
  const [{ error: joinError }] = await Promise.all([
    supabase
      .from("share_ride_passengers")
      .insert({ share_ride_id: ride.id, passenger_id: req.user.userId, status: "confirmed" }),
    supabase
      .from("share_rides")
      .update({ available_seats: ride.available_seats - 1 })
      .eq("id", ride.id),
  ]);

  if (joinError) return res.status(500).json({ error: "Failed to join ride" });

  // Notify the driver so they can see who joined
  req.app.get("io").to(`user_${ride.driver_id}`).emit("passenger_joined_share_ride", {
    rideId: ride.id,
    passengerId: req.user.userId,
  });

  res.json({ success: true });
});

// Get full details of a shared ride including its passenger list
router.get("/:id", auth, async (req, res) => {
  const { data: sharedRide, error } = await supabase
    .from("share_rides")
    .select("*, share_ride_passengers(*)")
    .eq("id", req.params.id)
    .single();

  if (error) return res.status(404).json({ error: "Ride not found" });

  res.json({ success: true, sharedRide });
});

module.exports = router;
