jest.mock("../../src/config/supabase", () => {
  const chainable = {
    select: jest.fn().mockReturnThis(),
  };
  return {
    from: jest.fn(() => chainable),
  };
});

const supabase = require("../../src/config/supabase");
const {
  pingDatabase,
  startDatabaseKeepalive,
  stopDatabaseKeepalive,
} = require("../../src/services/databaseKeepaliveService");

describe("Database Keepalive & Healthcheck Service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    stopDatabaseKeepalive();
  });

  afterEach(() => {
    stopDatabaseKeepalive();
  });

  test("returns healthy when ping query succeeds", async () => {
    const mockChain = supabase.from();
    mockChain.select.mockResolvedValueOnce({ error: null });

    const result = await pingDatabase({ maxRetries: 1 });

    expect(result.healthy).toBe(true);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.attempts).toBe(1);
    expect(supabase.from).toHaveBeenCalledWith("profiles");
  });

  test("retries when database query temporarily fails then succeeds", async () => {
    const mockChain = supabase.from();
    mockChain.select
      .mockResolvedValueOnce({ error: new Error("Connection timeout") })
      .mockResolvedValueOnce({ error: null });

    const result = await pingDatabase({ maxRetries: 2, initialDelayMs: 10 });

    expect(result.healthy).toBe(true);
    expect(result.attempts).toBe(2);
  });

  test("returns unhealthy when all retry attempts fail", async () => {
    const mockChain = supabase.from();
    mockChain.select.mockResolvedValue({
      error: new Error("Database paused"),
    });

    const result = await pingDatabase({ maxRetries: 2, initialDelayMs: 10 });

    expect(result.healthy).toBe(false);
    expect(result.error).toContain("Database paused");
    expect(result.attempts).toBe(2);
  });

  test("starts and stops keepalive timer cleanly", () => {
    const timer = startDatabaseKeepalive(100000);
    expect(timer).not.toBeNull();
    stopDatabaseKeepalive();
  });
});
