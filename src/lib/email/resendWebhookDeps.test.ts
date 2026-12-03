import { afterEach, describe, expect, it, vi } from "vitest";

const createSupabaseServiceClient = vi.fn(() => "service-client");
vi.mock("@/lib/supabase/service", () => ({ createSupabaseServiceClient }));
const store = { setStatus: vi.fn(), suppress: vi.fn() };
const createEmailLogStore = vi.fn(() => store);
vi.mock("@/lib/supabase/emailLog", () => ({ createEmailLogStore }));

const { resendWebhookDeps } = await import("./resendWebhookDeps");

describe("resendWebhookDeps", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("reads RESEND_WEBHOOK_SECRET and builds no client until asked", () => {
    vi.stubEnv("RESEND_WEBHOOK_SECRET", "whsec_abc");
    const deps = resendWebhookDeps();
    expect(deps.secret).toBe("whsec_abc");
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it("has no secret when the variable is unset", () => {
    vi.stubEnv("RESEND_WEBHOOK_SECRET", undefined);
    expect(resendWebhookDeps().secret).toBeUndefined();
  });

  it("builds the email log store over the service client once", () => {
    const deps = resendWebhookDeps();
    expect(deps.store()).toBe(store);
    expect(deps.store()).toBe(store);
    expect(createSupabaseServiceClient).toHaveBeenCalledOnce();
    expect(createEmailLogStore).toHaveBeenCalledWith("service-client");
  });

  it("tells the time in milliseconds", () => {
    const now = resendWebhookDeps().now();
    expect(Math.abs(now - Date.now())).toBeLessThan(1000);
  });

  it("logs with a prefix at each level", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { log } = resendWebhookDeps();
    log("error", "e", { a: 1 });
    log("warn", "w", {});
    log("info", "i", {});
    expect(error).toHaveBeenCalledWith("[resend-webhook] e", { a: 1 });
    expect(warn).toHaveBeenCalledWith("[resend-webhook] w", {});
    expect(info).toHaveBeenCalledWith("[resend-webhook] i", {});
  });
});
