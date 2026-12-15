import { beforeEach, describe, expect, it, vi } from "vitest";

const readLandingEntry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/visitor", () => ({ readLandingEntry }));

import { GET } from "./route";

describe("GET /api/landing-entry (2026-12 compute pass)", () => {
  beforeEach(() => {
    readLandingEntry.mockReset();
  });

  it("answers the signed-in visitor's entry, and lets nothing cache it", async () => {
    readLandingEntry.mockResolvedValue({ href: "/author", label: "Go to your quizzes" });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ href: "/author", label: "Go to your quizzes" });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(readLandingEntry).toHaveBeenCalledOnce();
  });
});
