describe("DATABASE_URL Project Ref Auto-Derivation", () => {
  function extractProjectRef(databaseUrl) {
    if (!databaseUrl) return null;
    const poolerMatch = String(databaseUrl).match(/postgres\.([a-z0-9_-]+):/i);
    if (poolerMatch) return poolerMatch[1];
    const directMatch = String(databaseUrl).match(/db\.([a-z0-9_-]+)\.supabase\.co/i);
    if (directMatch) return directMatch[1];
    return null;
  }

  test("extracts project ref from pooler connection string", () => {
    const poolerUrl =
      "postgresql://postgres.kkdfkapfynfhttixnrks:secretpassword@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres";
    expect(extractProjectRef(poolerUrl)).toBe("kkdfkapfynfhttixnrks");
  });

  test("extracts project ref from direct connection string", () => {
    const directUrl =
      "postgresql://postgres:secretpassword@db.kkdfkapfynfhttixnrks.supabase.co:5432/postgres";
    expect(extractProjectRef(directUrl)).toBe("kkdfkapfynfhttixnrks");
  });

  test("returns null for non-supabase database strings", () => {
    expect(extractProjectRef("postgresql://root:root@localhost:5432/test")).toBeNull();
    expect(extractProjectRef("")).toBeNull();
    expect(extractProjectRef(null)).toBeNull();
  });
});
