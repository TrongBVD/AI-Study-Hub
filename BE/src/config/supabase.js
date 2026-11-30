const path = require('path');
const { createClient } = require('@supabase/supabase-js');

// Load environment variables from BE/.env or current working directory
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
require('dotenv').config();

/**
 * Automatically extract the Supabase project ref from a PostgreSQL DATABASE_URL.
 * Supports both pooler format (postgres.<ref>:...) and direct format (db.<ref>.supabase.co).
 */
function extractProjectRef(databaseUrl) {
  if (!databaseUrl) return null;
  const poolerMatch = String(databaseUrl).match(/postgres\.([a-z0-9_-]+):/i);
  if (poolerMatch) return poolerMatch[1];
  const directMatch = String(databaseUrl).match(/db\.([a-z0-9_-]+)\.supabase\.co/i);
  if (directMatch) return directMatch[1];
  return null;
}

const derivedProjectRef = extractProjectRef(process.env.DATABASE_URL);
const supabaseUrl =
  process.env.SUPABASE_URL ||
  (derivedProjectRef ? `https://${derivedProjectRef}.supabase.co` : undefined);

// Use the Service Role Key to bypass Row Level Security (RLS) on the Backend and access Storage
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (String(supabaseKey || "").startsWith("sb_publishable_")) {
  console.warn(
    "[Supabase] SUPABASE_SERVICE_ROLE_KEY contains a publishable key. " +
      "Backend-only writes protected by RLS will fail until an sb_secret_ or service_role key is configured.",
  );
}

const supabase = createClient(supabaseUrl, supabaseKey);

module.exports = supabase;
