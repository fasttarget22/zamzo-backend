const http      = require("http");
const jwt       = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const { Server }   = require("socket.io");
const supabase     = require("./src/config/supabase");
const app          = require("./app");

// ─── HTTP server ─────────────────────────────────────────────────────────────
const server = http.createServer(app);

// ─── Rate limiting ────────────────────────────────────────────────────────────
// Applied here (not in app.js) so integration tests run without hitting limits.

// OTP request endpoint — very strict to prevent abuse
app.use("/api/auth/request-otp", rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_OTP_WINDOW_MS) || 15 * 60 * 1000,
  max:      parseInt(process.env.RATE_LIMIT_OTP_MAX)        || 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "RATE_LIMIT_EXCEEDED", message: "Too many OTP requests. Try again in 15 minutes." },
}));

// General auth routes (verify-otp, etc.)
app.use("/api/auth", rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_AUTH_WINDOW_MS) || 15 * 60 * 1000,
  max:      parseInt(process.env.RATE_LIMIT_AUTH_MAX)        || 50,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "RATE_LIMIT_EXCEEDED", message: "Too many authentication attempts. Try again later." },
}));

// All other API routes — generous limit for normal app usage
app.use("/api", rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_API_WINDOW_MS) || 15 * 60 * 1000,
  max:      parseInt(process.env.RATE_LIMIT_API_MAX)        || 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "RATE_LIMIT_EXCEEDED", message: "Too many requests. Please slow down." },
}));

// ─── Socket.io ────────────────────────────────────────────────────────────────
const corsOrigin = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",")
  : "*";

const io = new Server(server, {
  cors: { origin: corsOrigin, methods: ["GET", "POST"] },
});

app.set("io", io);

// Server-side helper: move all sockets belonging to a user into a ride room.
// REST handlers call this after creating a ride or accepting a bid so both
// parties receive room events without the client needing to emit join_ride.
app.set("joinUserToRide", (userId, rideId) => {
  const room = io.sockets.adapter.rooms.get(`user_${userId}`);
  if (!room) return;
  for (const socketId of room) {
    const sock = io.sockets.sockets.get(socketId);
    if (sock) sock.join(`ride_${rideId}`);
  }
});

// Authenticate WebSocket connections using the same JWT as HTTP requests
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error("Socket authentication required"));
  try {
    socket.user = jwt.verify(token, process.env.JWT_SECRET || "zamzo2026");
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

io.on("connection", async (socket) => {
  const { userId, userType } = socket.user;
  console.log(`[WS] Connected: ${socket.id} (${userType}: ${userId})`);

  // Personal room — lets REST handlers target this user directly
  socket.join(`user_${userId}`);

  // Admins join the shared room that receives SOS alerts and oversight events
  if (userType === "admin") socket.join("admins");

  // Auto-rejoin active ride rooms on reconnect so the client never misses events
  try {
    const col = userType === "driver" ? "driver_id" : "passenger_id";
    const { data: activeRides } = await supabase
      .from("rides")
      .select("id")
      .eq(col, userId)
      .in("status", ["waiting_bids", "in_progress"]);

    if (activeRides?.length) {
      activeRides.forEach((r) => socket.join(`ride_${r.id}`));
      console.log(`[WS] ${userId} auto-joined ${activeRides.length} active ride room(s)`);
    }
  } catch (err) {
    console.error("[WS] Auto-join error:", err.message);
  }

  socket.on("join_ride",  (rideId) => { socket.join(`ride_${rideId}`);  });
  socket.on("leave_ride", (rideId) => { socket.leave(`ride_${rideId}`); });
  socket.on("disconnect", () => { console.log(`[WS] Disconnected: ${socket.id} (${userId})`); });
});

// ─── Start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log("=".repeat(50));
  console.log("  ZAMZO BACKEND — PRODUCTION READY");
  console.log("=".repeat(50));
  console.log(`  Port:      ${PORT}`);
  console.log(`  Health:    http://localhost:${PORT}/health`);
  console.log(`  Mode:      ${process.env.NODE_ENV || "development"}`);
  console.log(`  Routes:    12 mounted`);
  console.log(`  Model:     No Commission (Zero commission for drivers)`);
  console.log("=".repeat(50));
});

// ─── Graceful shutdown ────────────────────────────────────────────────────────
function shutdown(signal) {
  console.log(`\n[${signal}] Graceful shutdown initiated...`);
  server.close(() => {
    console.log("[SHUTDOWN] HTTP server closed. Bye!");
    process.exit(0);
  });
  // Force exit if server doesn't close within 10 seconds
  setTimeout(() => {
    console.error("[SHUTDOWN] Forcing exit after 10s timeout");
    process.exit(1);
  }, 10_000);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT",  () => shutdown("SIGINT"));
process.on("uncaughtException", (err) => {
  console.error("[UNCAUGHT EXCEPTION]", err.message);
  shutdown("uncaughtException");
});
process.on("unhandledRejection", (reason) => {
  console.error("[UNHANDLED REJECTION]", reason);
});
