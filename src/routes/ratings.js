"use strict";
const router = require("express").Router();
const { auth } = require("../middleware/auth");
const supabase = require("../config/supabase");

const MAX_COMMENT_LEN = 500;

function isValidUUID(v) {
  return (
    typeof v === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  );
}

function isValidStars(v) {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5;
}

// POST /api/ratings/submit
router.post("/submit", auth, async (req, res) => {
  try {
    const { rideId, rateeId, stars, comment } = req.body || {};
    const raterId = req.user.userId;
    const raterType = req.user.userType;

    if (!isValidUUID(rideId)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "rideId must be a valid UUID",
      });
    }
    if (!isValidUUID(rateeId)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "rateeId must be a valid UUID",
      });
    }
    if (!isValidStars(stars)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_STARS",
        message: "stars must be an integer between 1 and 5",
      });
    }
    if (comment !== undefined && comment !== null) {
      if (typeof comment !== "string") {
        return res.status(400).json({
          success: false,
          error: "INVALID_INPUT",
          message: "comment must be a string",
        });
      }
      if (comment.length > MAX_COMMENT_LEN) {
        return res.status(400).json({
          success: false,
          error: "INVALID_INPUT",
          message: `comment must be ${MAX_COMMENT_LEN} characters or fewer`,
        });
      }
    }
    if (rateeId.toLowerCase() === raterId.toLowerCase()) {
      return res.status(400).json({
        success: false,
        error: "CANNOT_SELF_RATE",
        message: "You cannot rate yourself",
      });
    }

    const { data: ride, error: rideErr } = await supabase
      .from("rides")
      .select("id, passenger_uuid, driver_id, status")
      .eq("id", rideId)
      .single();

    if (rideErr || !ride) {
      return res.status(404).json({
        success: false,
        error: "RIDE_NOT_FOUND",
        message: "Ride not found",
      });
    }
    if (ride.status !== "completed") {
      return res.status(400).json({
        success: false,
        error: "RIDE_NOT_COMPLETED",
        message: "You can only rate a completed ride",
      });
    }

    const isPassenger = ride.passenger_uuid === raterId;
    const isDriver = ride.driver_id === raterId;
    if (!isPassenger && !isDriver) {
      return res.status(403).json({
        success: false,
        error: "UNAUTHORIZED",
        message: "You were not part of this ride",
      });
    }

    const { data: existing } = await supabase
      .from("ratings")
      .select("id")
      .eq("ride_id", rideId)
      .eq("rater_id", raterId)
      .single();

    if (existing) {
      return res.status(409).json({
        success: false,
        error: "ALREADY_RATED",
        message: "You have already rated this ride",
      });
    }

    const { data: rating, error: insertErr } = await supabase
      .from("ratings")
      .insert({
        ride_id: rideId,
        rater_id: raterId,
        rater_type: raterType,
        ratee_id: rateeId,
        stars,
        comment: comment || null,
      })
      .select()
      .single();

    if (insertErr) {
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to submit rating",
      });
    }

    req.app.get("io")?.to(`user_${rateeId}`).emit("new_rating", {
      rating_id: rating.id,
      stars,
      rater_type: raterType,
      ride_id: rideId,
    });

    res.json({ success: true, rating });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/ratings/user/:userId — public, no auth required
router.get("/user/:userId", async (req, res) => {
  try {
    const { data: ratings, error } = await supabase
      .from("ratings")
      .select("*")
      .eq("ratee_id", req.params.userId)
      .order("created_at", { ascending: false });

    if (error) {
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to fetch ratings",
      });
    }

    const list = ratings || [];
    const average_rating =
      list.length > 0
        ? parseFloat(
            (list.reduce((sum, r) => sum + r.stars, 0) / list.length).toFixed(2)
          )
        : 0;

    res.json({
      success: true,
      ratings: list,
      average_rating,
      total_ratings: list.length,
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/ratings/pending — auth required
router.get("/pending", auth, async (req, res) => {
  try {
    const isDriver = req.user.userType === "driver";
    const rideColumn = isDriver ? "driver_id" : "passenger_uuid";

    const { data: completedRides, error: ridesErr } = await supabase
      .from("rides")
      .select("id, passenger_uuid, driver_id, created_at")
      .eq(rideColumn, req.user.userId)
      .eq("status", "completed");

    if (ridesErr) {
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to fetch rides",
      });
    }

    const { data: alreadyRated, error: ratingsErr } = await supabase
      .from("ratings")
      .select("ride_id")
      .eq("rater_id", req.user.userId);

    if (ratingsErr) {
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to fetch ratings",
      });
    }

    const ratedIds = new Set((alreadyRated || []).map((r) => r.ride_id));
    const pending = (completedRides || []).filter((r) => !ratedIds.has(r.id));

    res.json({ success: true, pending_ratings: pending, count: pending.length });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

module.exports = router;
