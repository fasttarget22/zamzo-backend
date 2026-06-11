require("dotenv").config();
const path        = require("path");
const express     = require("express");
const cors        = require("cors");
const helmet      = require("helmet");
const compression = require("compression");
const supabase    = require("./src/config/supabase");

const app = express();

// HTTP security headers (helmet defaults: CSP, HSTS, X-Frame-Options, etc.)
// crossOriginEmbedderPolicy disabled so mobile clients can load mixed resources
app.use(helmet({ crossOriginEmbedderPolicy: false }));

// Gzip / Brotli response compression
app.use(compression());

// CORS — restrict to explicit origins in production via ALLOWED_ORIGINS env var
const corsOrigin = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",")
  : "*";
app.use(cors({ origin: corsOrigin }));

// Body parsing — 5 MB cap to accommodate base64-encoded images for /api/upload/image
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: false, limit: "5mb" }));

// ─── Health endpoint ────────────────────────────────────────────────────────
// Returns fast static info + a lightweight DB ping. Used by load balancers,
// uptime monitors, and Kubernetes liveness probes. Always returns 200 — DB
// status is reported in the body so the LB never drops the pod unexpectedly.
app.get("/health", async (req, res) => {
  let dbStatus   = "ok";
  let dbLatencyMs = 0;
  try {
    const t = Date.now();
    await supabase.from("users").select("count", { count: "exact", head: true });
    dbLatencyMs = Date.now() - t;
  } catch {
    dbStatus = "error";
  }

  res.json({
    status:          "OK",
    app:             "Zamzo Backend",
    version:         "1.0.0",
    model:           "No Commission",
    coverage:        "All Pakistan",
    uptime_seconds:  Math.floor(process.uptime()),
    timestamp:       new Date().toISOString(),
    database:        { status: dbStatus, latency_ms: dbLatencyMs },
    features: [
      "Authentication (OTP)",
      "Ride Requests",
      "Bidding & Counter-offers",
      "Manual Payments (PKR 1500/month)",
      "Safety & SOS",
      "Ratings",
      "In-App Chat",
      "Referrals",
      "Driver Verification",
      "Share Rides",
      "Real-time (Socket.io)",
    ],
    routes: [
      "/api/auth",
      "/api/rides",
      "/api/bids",
      "/api/payments",
      "/api/safety",
      "/api/chat",
      "/api/ratings",
      "/api/location",
      "/api/admin",
      "/api/verification",
      "/api/share-rides",
      "/api/referrals",
    ],
  });
});

// ─── Static files & Admin UI ────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, "public")));

// Serve admin dashboard at /admin with relaxed CSP to allow inline scripts
app.get("/admin", (req, res) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https:; font-src 'self' https: data:; img-src 'self' data: https:; connect-src *;"
  );
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

app.get("/driver", (req, res) => {
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https:; font-src 'self' https: data:; img-src 'self' data: https:; connect-src *;");
  res.sendFile(path.join(__dirname, "public", "driver.html"));
});

app.get("/passenger", (req, res) => {
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https:; font-src 'self' https: data:; img-src 'self' data: https:; connect-src *;");
  res.sendFile(path.join(__dirname, "public", "passenger.html"));
});

// ─── Route registry ─────────────────────────────────────────────────────────
const routes = [
  ["/api/auth",         "./src/routes/auth"],
  ["/api/rides",        "./src/routes/rides"],
  ["/api/bids",         "./src/routes/bids"],
  ["/api/safety",       "./src/routes/safety"],
  ["/api/chat",         "./src/routes/chat"],
  ["/api/ratings",      "./src/routes/ratings"],
  ["/api/location",     "./src/routes/location"],
  ["/api/admin",        "./src/routes/admin"],
  ["/api/verification", "./src/routes/verification"],
  ["/api/payments",     "./src/routes/payments"],
  ["/api/share-rides",  "./src/routes/shareRides"],
  ["/api/referrals",    "./src/routes/referrals"],
  ["/api/upload",       "./src/routes/upload"],
];

for (const [path, mod] of routes) {
  try {
    app.use(path, require(mod));
  } catch (err) {
    console.error(`[ROUTE ERROR] Failed to mount ${path}: ${err.message}`);
  }
}

// ─── 404 handler ────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error:   "NOT_FOUND",
    message: `${req.method} ${req.path} not found`,
  });
});

// ─── Global error handler ────────────────────────────────────────────────────
// Catches any error thrown/passed to next() in route handlers
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error("[UNHANDLED ERROR]", err.message);
  const isProd = process.env.NODE_ENV === "production";
  res.status(err.status || 500).json({
    success: false,
    error:   err.code || "SERVER_ERROR",
    message: isProd ? "Internal server error" : (err.message || "Internal server error"),
  });
});

module.exports = app;
