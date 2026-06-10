const router = require("express").Router();
const { auth, adminOnly } = require("../middleware/auth");
const supabase = require("../config/supabase");

const REFERRER_REWARD_PKR = 100;
const REFERRED_REWARD_PKR = 50;
const DRIVER_BONUS_DAYS = 7;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I to avoid confusion
const CODE_LENGTH = 6;

function generateCode() {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

// Increment referral credits for a user (creates row if none exists)
async function addCredits(userId, amount) {
  const { data: existing, error: fetchErr } = await supabase
    .from("referral_credits")
    .select("credits, total_earned")
    .eq("user_id", userId)
    .single();

  if (fetchErr && fetchErr.code !== "PGRST116") return;

  if (existing) {
    await supabase
      .from("referral_credits")
      .update({
        credits: existing.credits + amount,
        total_earned: existing.total_earned + amount,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId);
  } else {
    await supabase
      .from("referral_credits")
      .insert({ user_id: userId, credits: amount, total_earned: amount });
  }
}

// GET /api/referrals/my-code
// Returns caller's referral code, auto-creating one on first call.
router.get("/my-code", auth, async (req, res) => {
  try {
    const { userId } = req.user;

    let { data: rc, error: fetchErr } = await supabase
      .from("referral_codes")
      .select("code")
      .eq("user_id", userId)
      .single();

    if (fetchErr && fetchErr.code !== "PGRST116") {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch referral code" });
    }

    if (!rc) {
      let lastErr;
      for (let i = 0; i < 5; i++) {
        const code = generateCode();
        const { data, error: insertErr } = await supabase
          .from("referral_codes")
          .insert({ user_id: userId, code })
          .select("code")
          .single();
        if (!insertErr) { rc = data; break; }
        lastErr = insertErr;
      }
      if (!rc) {
        return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to generate referral code" });
      }
    }

    const [countRes, creditsRes] = await Promise.all([
      supabase.from("referrals").select("id", { count: "exact", head: true }).eq("referrer_id", userId),
      supabase.from("referral_credits").select("credits, total_earned").eq("user_id", userId).single(),
    ]);

    res.json({
      success: true,
      code: rc.code,
      total_referrals: countRes.count || 0,
      credits: creditsRes.data?.credits ?? 0,
      total_earned: creditsRes.data?.total_earned ?? 0,
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/referrals/stats
// Full referral stats for the authenticated user.
router.get("/stats", auth, async (req, res) => {
  try {
    const { userId } = req.user;

    const [rcRes, referralsRes, creditsRes] = await Promise.all([
      supabase.from("referral_codes").select("code, created_at").eq("user_id", userId).single(),
      supabase
        .from("referrals")
        .select("id, referred_id, status, created_at")
        .eq("referrer_id", userId)
        .order("created_at", { ascending: false }),
      supabase.from("referral_credits").select("credits, total_earned").eq("user_id", userId).single(),
    ]);

    const list = referralsRes.data || [];
    res.json({
      success: true,
      code: rcRes.data?.code || null,
      total_referrals: list.length,
      referrals: list,
      credits: creditsRes.data?.credits ?? 0,
      total_earned: creditsRes.data?.total_earned ?? 0,
      referrer_reward_pkr: REFERRER_REWARD_PKR,
      referred_reward_pkr: REFERRED_REWARD_PKR,
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// POST /api/referrals/apply
// Apply a referral code. Each user can only be referred once.
router.post("/apply", auth, async (req, res) => {
  try {
    const { userId, userType } = req.user;
    const { code } = req.body;

    if (!code || typeof code !== "string" || code.trim().length === 0) {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "code is required" });
    }
    const trimmedCode = code.trim().toUpperCase();

    // Check if this user has already been referred
    const { data: existingRef, error: refCheckErr } = await supabase
      .from("referrals")
      .select("id")
      .eq("referred_id", userId)
      .single();

    if (refCheckErr && refCheckErr.code !== "PGRST116") {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to check referral status" });
    }
    if (existingRef) {
      return res.status(409).json({ success: false, error: "ALREADY_REFERRED", message: "You have already applied a referral code" });
    }

    // Look up the referral code
    const { data: rc, error: rcErr } = await supabase
      .from("referral_codes")
      .select("user_id")
      .eq("code", trimmedCode)
      .single();

    if (rcErr && rcErr.code !== "PGRST116") {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to lookup referral code" });
    }
    if (!rc) {
      return res.status(404).json({ success: false, error: "INVALID_CODE", message: "Referral code not found" });
    }
    if (rc.user_id === userId) {
      return res.status(400).json({ success: false, error: "SELF_REFERRAL", message: "You cannot use your own referral code" });
    }

    const referrerId = rc.user_id;

    // Record the referral
    const { error: insertErr } = await supabase.from("referrals").insert({
      referrer_id: referrerId,
      referred_id: userId,
      code: trimmedCode,
      status: "rewarded",
    });

    if (insertErr) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to record referral" });
    }

    // Apply credits (best-effort — don't fail the response if credits fail)
    await addCredits(referrerId, REFERRER_REWARD_PKR);
    await addCredits(userId, REFERRED_REWARD_PKR);

    // Bonus trial days for referred driver
    let driverBonusDays = 0;
    if (userType === "driver") {
      const { data: driverSub } = await supabase
        .from("drivers_payment")
        .select("free_trial_end_date, in_free_trial")
        .eq("driver_id", userId)
        .single();

      let newEnd = new Date();
      if (driverSub?.free_trial_end_date && driverSub.in_free_trial) {
        const existing = new Date(driverSub.free_trial_end_date);
        if (existing > newEnd) newEnd = existing;
      }
      newEnd.setDate(newEnd.getDate() + DRIVER_BONUS_DAYS);

      await supabase
        .from("drivers_payment")
        .upsert(
          {
            driver_id: userId,
            in_free_trial: true,
            free_trial_end_date: newEnd.toISOString(),
            payment_status: "trial",
            can_accept_requests: true,
            outstanding_amount: 0,
          },
          { onConflict: "driver_id" }
        );

      driverBonusDays = DRIVER_BONUS_DAYS;
    }

    res.json({
      success: true,
      message: "Referral code applied successfully",
      rewards: {
        referrer_credits: REFERRER_REWARD_PKR,
        referred_credits: REFERRED_REWARD_PKR,
        driver_bonus_days: driverBonusDays,
      },
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/referrals/leaderboard
// Top 10 referrers by number of successful referrals. No auth required.
router.get("/leaderboard", async (req, res) => {
  try {
    const { data: rows, error } = await supabase
      .from("referrals")
      .select("referrer_id")
      .eq("status", "rewarded");

    if (error) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch leaderboard" });
    }

    const counts = {};
    for (const r of (rows || [])) {
      counts[r.referrer_id] = (counts[r.referrer_id] || 0) + 1;
    }

    const leaderboard = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([user_id, referral_count], idx) => ({ rank: idx + 1, user_id, referral_count }));

    res.json({ success: true, leaderboard });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/referrals/admin/list
// Admin: paginated list of all referrals.
router.get("/admin/list", auth, adminOnly, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const offset = parseInt(req.query.offset) || 0;

    const { data: referrals, error, count } = await supabase
      .from("referrals")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch referrals" });
    }

    res.json({
      success: true,
      referrals: referrals || [],
      total: count || 0,
      limit,
      offset,
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/referrals/admin/stats
// Admin: global referral program statistics.
router.get("/admin/stats", auth, adminOnly, async (req, res) => {
  try {
    const [totalRes, rewardedRes, creditsRes] = await Promise.all([
      supabase.from("referrals").select("id", { count: "exact", head: true }),
      supabase.from("referrals").select("id", { count: "exact", head: true }).eq("status", "rewarded"),
      supabase.from("referral_credits").select("total_earned"),
    ]);

    const totalCreditsIssued = (creditsRes.data || []).reduce((s, r) => s + (r.total_earned || 0), 0);

    res.json({
      success: true,
      stats: {
        total_referrals: totalRes.count || 0,
        rewarded_referrals: rewardedRes.count || 0,
        total_credits_issued_pkr: totalCreditsIssued,
        referrer_reward_pkr: REFERRER_REWARD_PKR,
        referred_reward_pkr: REFERRED_REWARD_PKR,
      },
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

module.exports = router;
