/**
 * run-migrations.js
 * Executes ALL_MIGRATIONS.sql against the Supabase PostgreSQL database.
 *
 * Usage:
 *   node scripts/run-migrations.js <DB_PASSWORD>
 *
 * The DB_PASSWORD is your Supabase database password.
 * Find it at: Supabase Dashboard → Your Project → Settings → Database → Connection string
 *
 * Example:
 *   node scripts/run-migrations.js mySecretPassword123
 */

const { Client } = require("pg");
const dns = require("dns");
const fs = require("fs");
const path = require("path");

const DB_PASSWORD = process.argv[2];
if (!DB_PASSWORD) {
  console.error("ERROR: Database password required.");
  console.error("Usage: node scripts/run-migrations.js <DB_PASSWORD>");
  console.error("");
  console.error("Get your password from:");
  console.error("  Supabase Dashboard → Project → Settings → Database → Connection string");
  process.exit(1);
}

// Supabase project ref extracted from SUPABASE_URL in .env
const PROJECT_REF = "tqeiexwrcrruhhvuyiay";

// Supabase connection pooler regions to try (APAC first — project IPv6 prefix
// 2406:da1a:: is AWS Asia Pacific; fall through to all other regions as backup).
const POOLER_REGIONS = [
  "ap-south-1",
  "ap-southeast-1",
  "ap-northeast-1",
  "ap-northeast-2",
  "us-east-1",
  "us-east-2",
  "eu-central-1",
  "eu-west-1",
];

async function tryConnect(host, port, user, password) {
  const c = new Client({
    host, port, database: "postgres", user, password,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 8000,
  });
  await c.connect();
  return c;
}

async function run() {
  const sqlFile = path.join(__dirname, "..", "migrations", "ALL_MIGRATIONS.sql");

  if (!fs.existsSync(sqlFile)) {
    console.error(`ERROR: Migration file not found: ${sqlFile}`);
    process.exit(1);
  }

  const sql = fs.readFileSync(sqlFile, "utf8");

  // The direct DB host (db.*.supabase.co) is IPv6-only and this machine has no
  // IPv6 routing.  Try the Supabase connection pooler instead — it uses IPv4.
  // Pooler user format: postgres.{project_ref}  (Supavisor routing header)
  console.log("Finding reachable Supabase connection pooler...\n");

  let client = null;
  let usedRegion = null;

  for (const region of POOLER_REGIONS) {
    const poolerHost = `aws-0-${region}.pooler.supabase.com`;
    const poolerUser = `postgres.${PROJECT_REF}`;
    process.stdout.write(`  Trying ${poolerHost} ... `);
    try {
      client = await tryConnect(poolerHost, 5432, poolerUser, DB_PASSWORD);
      usedRegion = region;
      console.log("Connected!");
      break;
    } catch (err) {
      console.log(`failed (${err.message.split("\n")[0]})`);
    }
  }

  if (!client) {
    console.error("\nAll pooler regions failed. Check that:");
    console.error("  1. The database password is correct");
    console.error("  2. Your IP is allowed in Supabase → Settings → Database → Network Restrictions");
    process.exit(1);
  }

  console.log(`\nConnected via pooler region: ${usedRegion}\n`);

  console.log("Running ALL_MIGRATIONS.sql...\n");

  try {
    await client.query(sql);
    console.log("All migrations applied successfully.\n");
  } catch (err) {
    console.error("Migration failed:", err.message);
    if (err.detail) console.error("Detail:", err.detail);
    if (err.hint)   console.error("Hint:",   err.hint);
    await client.end();
    process.exit(1);
  }

  // Verify all expected tables exist
  console.log("Verifying tables...\n");

  const expectedTables = [
    "users",
    "otps",
    "otp_rate_limits",
    "rides",
    "bids",
    "bid_history",
    "drivers_payment",
    "payment_records",
    "sos_alerts",
    "trusted_contacts",
    "trip_shares",
    "ratings",
    "chat_messages",
    "referral_codes",
    "referrals",
    "referral_credits",
    "drivers_verification",
  ];

  const { rows } = await client.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type   = 'BASE TABLE'
    ORDER BY table_name
  `);

  const existing = new Set(rows.map((r) => r.table_name));
  let allGood = true;

  console.log(`${"Table".padEnd(25)} Status`);
  console.log("-".repeat(40));

  for (const table of expectedTables) {
    const ok = existing.has(table);
    console.log(`${table.padEnd(25)} ${ok ? "OK" : "MISSING"}`);
    if (!ok) allGood = false;
  }

  // Show any extra tables
  const extra = [...existing].filter((t) => !expectedTables.includes(t));
  for (const table of extra) {
    console.log(`${table.padEnd(25)} (extra — not from Zamzo migrations)`);
  }

  console.log("");

  if (allGood) {
    console.log(`All ${expectedTables.length} Zamzo tables confirmed present.`);
    console.log("Database is ready for production.");
  } else {
    const missing = expectedTables.filter((t) => !existing.has(t));
    console.error(`WARNING: ${missing.length} table(s) missing: ${missing.join(", ")}`);
    console.error("These tables may need to be created via CREATE TABLE in your base schema.");
  }

  await client.end();
}

run().catch((err) => {
  console.error("Unexpected error:", err.message);
  process.exit(1);
});
