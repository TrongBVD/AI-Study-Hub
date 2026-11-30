const supabase = require("../config/supabase");

const KEEPALIVE_INTERVAL_MS = 24 * 60 * 60 * 1000; // Ping every 24 hours to prevent Supabase 7-day auto-pause
let keepaliveTimer = null;

/**
 * Ping the database with exponential backoff retry.
 * Handles cold-start spin-ups gracefully without crashing.
 */
async function pingDatabase(options = {}) {
  const maxRetries = Number.isInteger(options.maxRetries) ? options.maxRetries : 3;
  const initialDelayMs = Number(options.initialDelayMs) || 1000;

  let lastError = null;

  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    const startTime = Date.now();
    try {
      // Lightweight head count on profiles table to verify PostgREST & DB connectivity
      const { error } = await supabase
        .from("profiles")
        .select("id", { count: "exact", head: true });

      if (error) {
        throw error;
      }

      const latencyMs = Date.now() - startTime;
      return {
        healthy: true,
        latencyMs,
        attempts: attempt,
      };
    } catch (err) {
      lastError = err;
      const isLastAttempt = attempt >= maxRetries;

      if (!isLastAttempt) {
        const delay = initialDelayMs * 2 ** (attempt - 1);
        console.warn(
          `[Database Keepalive] Ping attempt ${attempt}/${maxRetries} failed (${err.message}). Retrying in ${delay}ms...`,
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  return {
    healthy: false,
    error: lastError?.message || "Unknown database connection error",
    attempts: maxRetries,
  };
}

/**
 * Start periodic keepalive heartbeat.
 * Prevents Supabase Free Tier from going to sleep / pause after 7 days of inactivity.
 */
function startDatabaseKeepalive(intervalMs = KEEPALIVE_INTERVAL_MS) {
  if (keepaliveTimer) {
    clearInterval(keepaliveTimer);
  }

  // Initial ping at startup (non-blocking)
  pingDatabase({ maxRetries: 2, initialDelayMs: 1500 })
    .then((result) => {
      if (result.healthy) {
        console.log(`[Database Keepalive] Initial ping successful (${result.latencyMs}ms).`);
      } else {
        console.warn("[Database Keepalive] Initial ping warning:", result.error);
      }
    })
    .catch((err) => {
      console.warn("[Database Keepalive] Initial ping failed:", err.message);
    });

  keepaliveTimer = setInterval(() => {
    pingDatabase({ maxRetries: 2, initialDelayMs: 2000 })
      .then((result) => {
        if (result.healthy) {
          console.log(`[Database Keepalive] Periodic heartbeat successful (${result.latencyMs}ms).`);
        } else {
          console.warn("[Database Keepalive] Heartbeat failed:", result.error);
        }
      })
      .catch((err) => {
        console.warn("[Database Keepalive] Heartbeat unexpected error:", err.message);
      });
  }, intervalMs);

  if (keepaliveTimer.unref) {
    keepaliveTimer.unref(); // Do not prevent process exit in tests
  }

  return keepaliveTimer;
}

function stopDatabaseKeepalive() {
  if (keepaliveTimer) {
    clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

module.exports = {
  pingDatabase,
  startDatabaseKeepalive,
  stopDatabaseKeepalive,
};
