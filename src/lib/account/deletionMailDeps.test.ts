import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const createSupabaseServiceClient = vi.fn(() => ({ rpc }));
vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => createSupabaseServiceClient(),
}));
vi.mock("@/lib/email", () => ({ getMailer: () => ({ send: vi.fn() }) }));

const { deletionMailDeps } = await import("./deletionMailDeps");

afterEach(() => {
  vi.unstubAllEnvs();
  createSupabaseServiceClient.mockClear();
  rpc.mockReset();
});

describe("deletionMailDeps", () => {
  it("reads CRON_SECRET and builds no service client until asked", () => {
    vi.stubEnv("CRON_SECRET", "x".repeat(40));
    const deps = deletionMailDeps();
    expect(deps.secret).toBe("x".repeat(40));
    expect(deps.limiter).toBeDefined();
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it("reads the queue through one service client, and builds a sender", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const deps = deletionMailDeps();
    await expect(deps.store().due()).resolves.toEqual([]);
    expect(typeof deps.send()).toBe("function");
    expect(createSupabaseServiceClient).toHaveBeenCalledOnce();
    expect(deps.origin(new Headers({ host: "learn.example" }))).toMatch(/^https?:\/\//);
  });
});
