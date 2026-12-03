import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const createSupabaseServiceClient = vi.fn(() => ({ rpc }));

vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => createSupabaseServiceClient(),
}));
vi.mock("@/lib/email", () => ({ getMailer: () => ({ send: vi.fn() }) }));

const { ownerDigestDeps } = await import("./digestDeps");

afterEach(() => {
  vi.unstubAllEnvs();
  createSupabaseServiceClient.mockClear();
  rpc.mockReset();
});

describe("ownerDigestDeps", () => {
  it("reads CRON_SECRET and builds no service client until asked", () => {
    vi.stubEnv("CRON_SECRET", "x".repeat(40));
    const deps = ownerDigestDeps();
    expect(deps.secret).toBe("x".repeat(40));
    expect(deps.limiter).toBeDefined();
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it("reads rows and recipients through one service client, and builds a sender", async () => {
    rpc.mockImplementation(async (fn: string) =>
      fn === "owner_digest_rows"
        ? { data: [], error: null }
        : { data: [{ profile_id: "p", email: "o@learn.example" }], error: null },
    );
    const deps = ownerDigestDeps();
    await expect(deps.rows(new Date("2026-12-03T14:00:00Z"))).resolves.toEqual([]);
    await expect(deps.recipients()).resolves.toEqual([
      { profileId: "p", email: "o@learn.example" },
    ]);
    expect(createSupabaseServiceClient).toHaveBeenCalledOnce();
    expect(typeof deps.send()).toBe("function");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("SITE_URL", "https://learn.example");
    expect(deps.origin(new Headers({ host: "evil.example" }))).toBe("https://learn.example");
  });
});
