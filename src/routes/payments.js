const router = require("express").Router();
const { auth } = require("../middleware/auth");
const supabase = require("../config/supabase");

const MONTHLY_FEE_PKR = 1500;
const TRIAL_DAYS = 60;

// GET /api/payments/status
// Returns the driver's subscription status. Auto-creates a 60-day trial on first access.
router.get("/status", auth, async (req, res) => {
  try {
    const { data: sub, error } = await supabase
      .from("drivers_payment")
      .select("*")
      .eq("driver_id", req.user.userId)
      .single();

    // PGRST116 = no row yet — first time this driver calls the endpoint
    if (error && error.code !== "PGRST116") {
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to fetch payment status",
      });
    }

    if (!sub) {
      const trialEnd = new Date();
      trialEnd.setDate(trialEnd.getDate() + TRIAL_DAYS);

      const { data: newSub, error: insertErr } = await supabase
        .from("drivers_payment")
        .insert({
          driver_id: req.user.userId,
          in_free_trial: true,
          free_trial_end_date: trialEnd.toISOString(),
          payment_status: "trial",
          can_accept_requests: true,
          months_paid: 0,
          outstanding_amount: 0,
        })
        .select()
        .single();

      if (insertErr) {
        return res.status(500).json({
          success: false,
          error: "SERVER_ERROR",
          message: "Failed to start trial",
        });
      }

      return res.json({
        success: true,
        payment: {
          ...newSub,
          status: "trial",
          days_left_in_trial: TRIAL_DAYS,
          monthly_fee_pkr: MONTHLY_FEE_PKR,
        },
      });
    }

    // Auto-expire: trial end date passed but record not yet updated
    let current = sub;
    if (sub.in_free_trial && sub.free_trial_end_date && new Date(sub.free_trial_end_date) < new Date()) {
      const { data: expired } = await supabase
        .from("drivers_payment")
        .update({
          in_free_trial: false,
          payment_status: "overdue",
          can_accept_requests: false,
          outstanding_amount: MONTHLY_FEE_PKR,
        })
        .eq("driver_id", req.user.userId)
        .select()
        .single();
      if (expired) current = expired;
    }

    const daysLeft =
      current.in_free_trial && current.free_trial_end_date
        ? Math.max(0, Math.ceil((new Date(current.free_trial_end_date) - Date.now()) / 86400000))
        : null;

    res.json({
      success: true,
      payment: {
        ...current,
        status: current.payment_status || "unknown",
        days_left_in_trial: daysLeft,
        monthly_fee_pkr: MONTHLY_FEE_PKR,
      },
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/payments/history
// Returns the driver's payment records, most recent first.
router.get("/history", auth, async (req, res) => {
  try {
    const { data: payments, error } = await supabase
      .from("payment_records")
      .select("*")
      .eq("driver_id", req.user.userId)
      .order("payment_date", { ascending: false });

    if (error) {
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to fetch payment history",
      });
    }

    res.json({ success: true, payments: payments || [] });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

module.exports = router;
