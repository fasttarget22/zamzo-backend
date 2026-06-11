const router = require("express").Router();
const axios  = require("axios");
const { auth } = require("../middleware/auth");

// POST /api/upload/image
// Body (JSON): { image: "<base64 string or data-URL>" }
// Returns:     { success: true, url, thumb_url }
//
// Client flow: pick image → base64 encode → POST here → get back URL → use URL
// in /api/verification/submit fields (cnicImageFront, drivingLicense, etc.)
router.post("/image", auth, async (req, res) => {
  const { image } = req.body || {};

  if (!image || typeof image !== "string" || !image.trim()) {
    return res.status(400).json({
      success: false,
      error: "INVALID_INPUT",
      message: "image (base64 string) is required",
    });
  }

  const apiKey = process.env.IMGBB_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      success: false,
      error: "NOT_CONFIGURED",
      message: "Image upload service not configured on server",
    });
  }

  // Strip data-URL prefix if present (e.g. "data:image/jpeg;base64,...")
  const base64 = image.replace(/^data:[^;]+;base64,/, "");

  try {
    const params = new URLSearchParams({ key: apiKey, image: base64 });

    const { data: imgbbRes } = await axios.post(
      "https://api.imgbb.com/1/upload",
      params,
      { timeout: 30_000 }
    );

    const d = imgbbRes?.data;
    if (!d?.url) {
      return res.status(502).json({
        success: false,
        error: "UPLOAD_FAILED",
        message: "ImgBB did not return an image URL",
      });
    }

    res.json({
      success:   true,
      url:       d.url,
      thumb_url: d.thumb?.url || d.medium?.url || d.url,
    });
  } catch (err) {
    const msg = err.response?.data?.error?.message || err.message;
    res.status(502).json({
      success: false,
      error:   "UPLOAD_FAILED",
      message: `Upload failed: ${msg}`,
    });
  }
});

module.exports = router;
