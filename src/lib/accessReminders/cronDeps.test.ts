import { afterEach, describe, expect, it, vi } from "vitest";

const createSupabaseServiceClient = vi.fn(() => "service-client");
const createAccessReminderStore = vi.fn(() => "store");
const getMailer = vi.fn(() => "mailer");

vi.mock("@/lib/supabase/service", () => ({
  createSupabaseServiceClient: () => createSupabaseServiceClient(),
}));
vi.mock("@/lib/supabase/accessReminders", () => ({
  createAccessReminderStore: (...args: unknown[]) => createAccessReminderStore(...(args as [])),
}));
vi.mock("@/lib/email", async (original) => ({
  ...(await original<typeof import("@/lib/email")>()),
  getMailer: () => getMailer(),
}));

const { accessReminderCronDeps } = await import("./cronDeps");

afterEach(() => {
  vi.unstubAllEnvs();
  createSupabaseServiceClient.mockClear();
  createAccessReminderStore.mockClear();
});

describe("accessReminderCronDeps", () => {
  it("reads CRON_SECRET and builds no client until asked", () => {
    vi.stubEnv("CRON_SECRET", "x".repeat(40));
    const deps = accessReminderCronDeps();
    expect(deps.secret).toBe("x".repeat(40));
    expect(deps.limiter).toBeDefined();
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it("makes the store with the service role, the mailer and the origin when asked", () => {
    vi.stubEnv("SITE_URL", "https://www.learnursing.app");
    vi.stubEnv("VERCEL_ENV", "production");
    const deps = accessReminderCronDeps();
    expect(deps.store()).toBe("store");
    expect(createAccessReminderStore).toHaveBeenCalledWith("service-client");
    expect(deps.mailer()).toBe("mailer");
    expect(deps.origin(new Headers({ host: "learn.example" }))).toMatch(/^https?:\/\//);
  });
});
