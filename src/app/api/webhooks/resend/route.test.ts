import { describe, expect, it, vi } from "vitest";

const handleResendWebhook = vi.fn(async () => new Response(null, { status: 204 }));
vi.mock("@/lib/email/resendWebhook", () => ({
  handleResendWebhook: (...args: unknown[]) => handleResendWebhook(...(args as [])),
}));
vi.mock("@/lib/email/resendWebhookDeps", () => ({ resendWebhookDeps: () => "deps" }));

const route = await import("./route");

describe("/api/webhooks/resend", () => {
  it("answers POST only", () => {
    expect(Object.keys(route)).toEqual(["POST"]);
  });

  it("hands the untouched request to the handler with the real dependencies", async () => {
    const request = new Request("https://learn.example/api/webhooks/resend", {
      method: "POST",
      body: "{}",
    });
    const response = await route.POST(request);
    expect(response.status).toBe(204);
    expect(handleResendWebhook).toHaveBeenCalledWith(request, "deps");
    expect(request.bodyUsed).toBe(false);
  });
});
