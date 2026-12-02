import { beforeEach, describe, expect, it, vi } from "vitest";

/** #628: Start on the Review card, and "Review more" at the end of a sitting. */

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
const requireStudent = vi.fn(async () => ({ userId: "student-628" }));
vi.mock("@/lib/classes/viewer", () => ({ requireStudent }));
vi.mock("@/lib/supabase/service", () => ({ createSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/rateLimit/postgresStore", () => ({ sharedRateLimitStore: () => ({}) }));
vi.mock("@/lib/practice/store", () => ({ reviewListStore: () => ({}) }));
const startReviewSitting = vi.fn();
vi.mock("@/lib/practice/review", async (original) => ({
  ...(await original<typeof import("@/lib/practice/review")>()),
  startReviewSitting,
}));

const { startReviewAction } = await import("./actions");
const { REVIEW_REFUSALS } = await import("@/lib/practice/review");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("startReviewAction", () => {
  it("starts a sitting for the verified student and opens it", async () => {
    startReviewSitting.mockResolvedValue({ kind: "started", runId: "run-628" });
    await expect(startReviewAction()).rejects.toThrow("redirect:/learn/review/run-628");
    expect(requireStudent).toHaveBeenCalledTimes(1);
    expect(startReviewSitting).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "student-628",
      expect.any(Number),
    );
  });

  it.each(["rate_limited", "empty", "failed"] as const)("says why for %s", async (kind) => {
    startReviewSitting.mockResolvedValue({ kind });
    await expect(startReviewAction()).resolves.toEqual({
      error: REVIEW_REFUSALS[kind],
    });
  });
});
