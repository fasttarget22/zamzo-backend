const { createClient } = require("@supabase/supabase-js");

// Service key bypasses Row Level Security — never expose it to clients or commit it to git
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

module.exports = supabase;
