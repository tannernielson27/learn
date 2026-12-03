import { describe, expect, it, vi } from "vitest";

const handleOwnerDigest = vi.fn(async () => new Response(null, { status: 204 }));
vi.mock("@/lib/ownerDigest/digestRoute", () => ({
  handleOwnerDigest: (...args: unknown[]) => handleOwnerDigest(...(args as [])),
}));
vi.mock("@/lib/ownerDigest/digestDeps", () => ({ ownerDigestDeps: () => "deps" }));

const route = await import("./route");

describe("/api/cron/owner-digest", () => {
  it("answers POST only, so no GET, prefetch or crawler can start a run", () => {
    expect(Object.keys(route).sort()).toEqual(["POST", "maxDuration"]);
  });

  it("hands the request to the handler with the real dependencies", async () => {
    const request = new Request("https://learn.example/api/cron/owner-digest", { method: "POST" });
    const response = await route.POST(request);
    expect(response.status).toBe(204);
    expect(handleOwnerDigest).toHaveBeenCalledWith(request, "deps");
  });
});
