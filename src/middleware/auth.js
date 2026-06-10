const jwt = require("jsonwebtoken");

// Validates JWT from Authorization: Bearer <token> header
const auth = (req, res, next) => {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) return res.status(401).json({ error: "No token" });

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET || "zamzo2026");
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
};

// Must be used after `auth` — checks that the verified user is an admin
const adminOnly = (req, res, next) => {
  if (!req.user || req.user.userType !== "admin") {
    return res.status(403).json({ error: "Admin only" });
  }
  next();
};

module.exports = { auth, adminOnly };
