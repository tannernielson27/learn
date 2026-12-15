import { describe, expect, it, vi } from "vitest";

const handleDeletionMail = vi.fn(async () => new Response(null, { status: 204 }));
vi.mock("@/lib/account/deletionMailRoute", () => ({
  handleDeletionMail: (...args: unknown[]) => handleDeletionMail(...(args as [])),
}));
vi.mock("@/lib/account/deletionMailDeps", () => ({ deletionMailDeps: () => "deps" }));

const route = await import("./route");

describe("/api/cron/account-deletion", () => {
  it("answers POST only, so no GET, prefetch or crawler can start a run", () => {
    expect(Object.keys(route).sort()).toEqual(["POST", "maxDuration"]);
  });

  it("hands the request to the handler with the real dependencies", async () => {
    const request = new Request("https://learn.example/api/cron/account-deletion", {
      method: "POST",
    });
    const response = await route.POST(request);
    expect(response.status).toBe(204);
    expect(handleDeletionMail).toHaveBeenCalledWith(request, "deps");
  });
});
