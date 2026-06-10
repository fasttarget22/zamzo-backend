const router = require("express").Router();
const { auth } = require("../middleware/auth");
const supabase = require("../config/supabase");

// Pakistan CNIC: exactly 13 digits (dashes stripped before validation)
const CNIC_REGEX = /^\d{13}$/;

function normalizeCnic(value) {
  if (typeof value !== "string") return null;
  return value.replace(/-/g, "").trim();
}

function computeStatus(record) {
  if (record.is_verified) return "approved";
  if (record.rejection_reason) return "rejected";
  return "pending";
}

// POST /api/verification/submit
// Driver submits (or resubmits after rejection) their verification documents.
// All image fields are Supabase Storage URLs uploaded from the mobile app.
router.post("/submit", auth, async (req, res) => {
  try {
    if (req.user.userType !== "driver") {
      return res.status(403).json({
        success: false,
        error: "DRIVER_ONLY",
        message: "Only drivers can submit verification documents",
      });
    }

    const {
      cnicNumber,
      cnicImageFront,
      cnicImageBack,
      drivingLicense,
      carModel,
      carColor,
      carRegistration,
      carPhoto,
      driverPhoto,
    } = req.body || {};

    if (!cnicNumber) {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "cnicNumber is required" });
    }
    const normalizedCnic = normalizeCnic(cnicNumber);
    if (!normalizedCnic || !CNIC_REGEX.test(normalizedCnic)) {
      return res.status(400).json({ success: false, error: "INVALID_CNIC", message: "cnicNumber must be exactly 13 digits" });
    }

    if (!cnicImageFront || typeof cnicImageFront !== "string" || !cnicImageFront.trim()) {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "cnicImageFront is required" });
    }
    if (!drivingLicense || typeof drivingLicense !== "string" || !drivingLicense.trim()) {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "drivingLicense is required" });
    }
    if (!carRegistration || typeof carRegistration !== "string" || !carRegistration.trim()) {
      return res.status(400).json({ success: false, error: "INVALID_INPUT", message: "carRegistration is required" });
    }

    const { data, error } = await supabase
      .from("drivers_verification")
      .upsert(
        {
          driver_id: req.user.userId,
          cnic_number: normalizedCnic,
          cnic_image_front: cnicImageFront.trim(),
          cnic_image_back: (cnicImageBack && typeof cnicImageBack === "string") ? cnicImageBack.trim() : null,
          driving_license: drivingLicense.trim(),
          car_model: (carModel && typeof carModel === "string") ? carModel.trim() : null,
          car_color: (carColor && typeof carColor === "string") ? carColor.trim() : null,
          car_registration: carRegistration.trim().toUpperCase(),
          car_photo: (carPhoto && typeof carPhoto === "string") ? carPhoto.trim() : null,
          driver_photo: (driverPhoto && typeof driverPhoto === "string") ? driverPhoto.trim() : null,
          is_verified: false,
          rejection_reason: null,
          submitted_at: new Date().toISOString(),
        },
        { onConflict: "driver_id" }
      )
      .select()
      .single();

    if (error) {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to submit documents" });
    }

    res.json({
      success: true,
      message: "Documents submitted successfully",
      verification: { ...data, status: computeStatus(data) },
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// GET /api/verification/status
// Returns the calling driver's verification status.
router.get("/status", auth, async (req, res) => {
  try {
    const { data: verification, error } = await supabase
      .from("drivers_verification")
      .select("*")
      .eq("driver_id", req.user.userId)
      .single();

    if (error && error.code !== "PGRST116") {
      return res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Failed to fetch verification status" });
    }

    if (!verification) {
      return res.json({ success: true, verification: { status: "not_submitted", is_verified: false } });
    }

    res.json({
      success: true,
      verification: { ...verification, status: computeStatus(verification) },
    });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

module.exports = router;
