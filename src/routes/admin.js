const router = require("express").Router();
const jwt = require("jsonwebtoken");
const { createHash, timingSafeEqual } = require("crypto");
const { auth, adminOnly } = require("../middleware/auth");
const supabase = require("../config/supabase");

// Constant-time string comparison (prevents timing attacks).
// Hashes both sides to guarantee equal-length buffers for timingSafeEqual.
function safeEq(a, b) {
  const ha = createHash("sha256").update(String(a)).digest();
  const hb = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

// Admin login — email + password checked against ADMIN_EMAIL / ADMIN_PASSWORD env vars.
// Returns a 24-hour JWT with userType "admin". No OTP involved.
router.post("/login", (req, res) => {
  const { email, password } = req.body || {};

  if (!email || typeof email !== "string" || !password || typeof password !== "string") {
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "email and password are required" });
  }

  const adminEmail = process.env.ADMIN_EMAIL || "";
  const adminPass  = process.env.ADMIN_PASSWORD || "";

  if (!adminEmail || !adminPass) {
    return res.status(503).json({ success: false, error: "NOT_CONFIGURED", message: "Admin credentials not configured on server" });
  }

  const emailOk = safeEq(email.toLowerCase(), adminEmail.toLowerCase());
  const passOk  = safeEq(password, adminPass);

  if (!emailOk || !passOk) {
    return res.status(401).json({ success: false, error: "INVALID_CREDENTIALS", message: "Invalid email or password" });
  }

  const token = jwt.sign(
    { userId: "admin", userType: "admin", email: adminEmail },
    process.env.JWT_SECRET || "zamzo2026",
    { expiresIn: "24h" }
  );

  res.json({ success: true, token });
});

const MONTHLY_FEE_PKR = 1500;
const TRIAL_DAYS = 60;
const SUBSCRIPTION_DAYS = 30;

// Dashboard — aggregates real counts from all key tables in parallel
router.get("/dashboard", auth, adminOnly, async (req, res) => {
  const [driversRes, passengersRes, ridesRes, subsRes] = await Promise.all([
    supabase.from("users").select("*", { count: "exact", head: true }).eq("user_type", "driver"),
    supabase.from("users").select("*", { count: "exact", head: true }).eq("user_type", "passenger"),
    supabase.from("rides").select("*", { count: "exact", head: true }).in("status", ["waiting_bids", "in_progress"]),
    supabase.from("drivers_payment").select("in_free_trial, payment_status, can_accept_requests"),
  ]);

  const subs = subsRes.data || [];
  const payment = {
    inTrial:  subs.filter((s) => s.in_free_trial).length,
    active:   subs.filter((s) => !s.in_free_trial && s.payment_status === "active").length,
    pending:  subs.filter((s) => !s.in_free_trial && s.payment_status === "pending").length,
    overdue:  subs.filter((s) => !s.can_accept_requests).length,
  };

  res.json({
    success: true,
    stats: {
      totalDrivers:    driversRes.count,
      totalPassengers: passengersRes.count,
      activeRides:     ridesRes.count,
      payment,
    },
  });
});

// List all registered drivers
router.get("/drivers", auth, adminOnly, async (req, res) => {
  const { data: drivers, error } = await supabase
    .from("users")
    .select("id, phone_number, name, created_at")
    .eq("user_type", "driver")
    .order("created_at", { ascending: false });

  if (error) return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch drivers" });

  res.json({ success: true, drivers });
});

// Admin records a manual cash/bank payment (PKR 1500/month) and marks the driver active
router.post("/payment/record", auth, adminOnly, async (req, res) => {
  const { driverId, amount, paymentDate, paymentMethod = "cash", notes } = req.body;

  if (!driverId || typeof driverId !== "string") {
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "driverId is required" });
  }
  if (amount === undefined || amount === null) {
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "amount is required" });
  }
  if (typeof amount !== "number" || amount <= 0) {
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "amount must be a positive number" });
  }
  if (!paymentDate || typeof paymentDate !== "string") {
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "paymentDate is required" });
  }

  const parsedDate = new Date(paymentDate);
  if (isNaN(parsedDate.getTime())) {
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "paymentDate must be a valid date string" });
  }

  const nextDue = new Date(parsedDate);
  nextDue.setDate(nextDue.getDate() + SUBSCRIPTION_DAYS);
  const nextDueStr = nextDue.toISOString().split("T")[0];

  const { error: recordError } = await supabase.from("payment_records").insert({
    driver_id: driverId,
    amount,
    payment_date: paymentDate,
    payment_method: paymentMethod,
    notes: notes || null,
    recorded_by: req.user.userId,
  });

  if (recordError) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to record payment" });
  }

  const { data: updated, error: updateError } = await supabase
    .from("drivers_payment")
    .upsert(
      {
        driver_id: driverId,
        in_free_trial: false,
        payment_status: "active",
        can_accept_requests: true,
        outstanding_amount: 0,
        last_payment_date: paymentDate,
        last_payment_method: paymentMethod,
        next_payment_due_date: nextDueStr,
      },
      { onConflict: "driver_id" }
    )
    .select()
    .single();

  if (updateError) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Payment recorded but status update failed" });
  }

  res.json({
    success: true,
    message: "Payment recorded",
    next_payment_due: nextDueStr,
    payment: updated,
  });
});

// Admin extends a driver's trial by 60 days
router.post("/trial/regenerate", auth, adminOnly, async (req, res) => {
  const { driverId } = req.body;

  if (!driverId || typeof driverId !== "string") {
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "driverId is required" });
  }

  const newTrialEnd = new Date();
  newTrialEnd.setDate(newTrialEnd.getDate() + TRIAL_DAYS);

  const { data: updated, error } = await supabase
    .from("drivers_payment")
    .upsert(
      {
        driver_id: driverId,
        in_free_trial: true,
        free_trial_end_date: newTrialEnd.toISOString(),
        payment_status: "trial",
        can_accept_requests: true,
        outstanding_amount: 0,
      },
      { onConflict: "driver_id" }
    )
    .select()
    .single();

  if (error) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to regenerate trial" });
  }

  res.json({
    success: true,
    message: "Trial extended +60 days",
    trial_ends_at: newTrialEnd.toISOString(),
    payment: updated,
  });
});

// List drivers with overdue payments (can_accept_requests = false, not in trial)
router.get("/payments/overdue", auth, adminOnly, async (req, res) => {
  const { data: drivers, error } = await supabase
    .from("drivers_payment")
    .select("driver_id, payment_status, outstanding_amount, next_payment_due_date, last_payment_date")
    .eq("can_accept_requests", false)
    .neq("payment_status", "trial")
    .order("next_payment_due_date", { ascending: true });

  if (error) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch overdue drivers" });
  }

  const list = drivers || [];
  res.json({ success: true, overdue_count: list.length, drivers: list });
});

// List all SOS alerts (most recent first) — for admin safety dashboard
router.get("/sos/alerts", auth, adminOnly, async (req, res) => {
  const { data: alerts, error } = await supabase
    .from("sos_alerts")
    .select("*")
    .order("triggered_at", { ascending: false })
    .limit(100);

  if (error) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch SOS alerts" });
  }

  res.json({ success: true, alerts: alerts || [] });
});

// List the 50 most recent ratings for the admin review dashboard
router.get("/ratings", auth, adminOnly, async (req, res) => {
  const { data: ratings, error } = await supabase
    .from("ratings")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch ratings" });
  }

  res.json({ success: true, ratings: ratings || [] });
});

// Full chat history for a ride — admin auditing, no participant check
router.get("/chat/:rideId", auth, adminOnly, async (req, res) => {
  const { data: messages, error } = await supabase
    .from("chat_messages")
    .select("*")
    .eq("ride_id", req.params.rideId)
    .order("created_at", { ascending: true });

  if (error) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch messages" });
  }

  const list = messages || [];
  res.json({ success: true, messages: list, count: list.length });
});

// List pending driver verification submissions (not yet reviewed)
router.get("/verifications", auth, adminOnly, async (req, res) => {
  const { data: verifications, error } = await supabase
    .from("drivers_verification")
    .select("*")
    .eq("is_verified", false)
    .is("rejection_reason", null)
    .order("submitted_at", { ascending: true });

  if (error) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch verifications" });
  }

  const list = verifications || [];
  res.json({ success: true, verifications: list, count: list.length });
});

// List ALL verification submissions with optional ?status= filter
// status: pending | approved | rejected
router.get("/verifications/all", auth, adminOnly, async (req, res) => {
  const { status } = req.query;

  let query = supabase
    .from("drivers_verification")
    .select("*")
    .order("submitted_at", { ascending: false });

  if (status === "approved") {
    query = query.eq("is_verified", true);
  } else if (status === "rejected") {
    query = query.eq("is_verified", false).not("rejection_reason", "is", null);
  } else if (status === "pending") {
    query = query.eq("is_verified", false).is("rejection_reason", null);
  }

  const { data: verifications, error } = await query;

  if (error) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch verifications" });
  }

  const list = verifications || [];
  res.json({ success: true, verifications: list, count: list.length, status: status || "all" });
});

// Get a single driver's verification record
router.get("/verifications/:driverId", auth, adminOnly, async (req, res) => {
  const { data: verification, error } = await supabase
    .from("drivers_verification")
    .select("*")
    .eq("driver_id", req.params.driverId)
    .single();

  if (error && error.code !== "PGRST116") {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch verification" });
  }
  if (!verification) {
    return res.status(404).json({ success: false, error: "NOT_FOUND", message: "Verification record not found" });
  }

  const status = verification.is_verified ? "approved" : verification.rejection_reason ? "rejected" : "pending";
  res.json({ success: true, verification: { ...verification, status } });
});

// Approve a driver's verification documents
router.put("/verifications/:driverId/approve", auth, adminOnly, async (req, res) => {
  const verificationDate = new Date().toISOString();

  const { data: updated, error } = await supabase
    .from("drivers_verification")
    .update({ is_verified: true, verification_date: verificationDate, rejection_reason: null })
    .eq("driver_id", req.params.driverId)
    .select()
    .single();

  if (error) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to approve verification" });
  }
  if (!updated) {
    return res.status(404).json({ success: false, error: "NOT_FOUND", message: "Verification record not found" });
  }

  req.app.get("io")?.to(`user_${req.params.driverId}`).emit("verification_approved", {
    driverId: req.params.driverId,
    verifiedAt: verificationDate,
  });

  res.json({ success: true, message: "Verification approved", verification: { ...updated, status: "approved" } });
});

// Reject a driver's documents with a required reason
router.put("/verifications/:driverId/reject", auth, adminOnly, async (req, res) => {
  const { reason } = req.body || {};

  if (!reason || typeof reason !== "string" || !reason.trim()) {
    return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "rejection reason is required" });
  }

  const { data: updated, error } = await supabase
    .from("drivers_verification")
    .update({ is_verified: false, rejection_reason: reason.trim(), verification_date: null })
    .eq("driver_id", req.params.driverId)
    .select()
    .single();

  if (error) {
    return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to reject verification" });
  }
  if (!updated) {
    return res.status(404).json({ success: false, error: "NOT_FOUND", message: "Verification record not found" });
  }

  req.app.get("io")?.to(`user_${req.params.driverId}`).emit("verification_rejected", {
    driverId: req.params.driverId,
    reason: reason.trim(),
  });

  res.json({ success: true, message: "Verification rejected", verification: { ...updated, status: "rejected" } });
});

module.exports = router;
