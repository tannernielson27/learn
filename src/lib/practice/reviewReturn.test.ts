import { describe, expect, it } from "vitest";
import { isReviewReturn, reviewReturnLabel } from "./reviewReturn";

describe("the line under a review answer (#628)", () => {
  it("says when the question comes back, in days, or that it is learned", () => {
    expect(reviewReturnLabel({ kind: "back", days: 1 })).toBe("Back tomorrow");
    expect(reviewReturnLabel({ kind: "back", days: 3 })).toBe("Back in 3 days");
    expect(reviewReturnLabel({ kind: "back", days: 7 })).toBe("Back in 7 days");
    expect(reviewReturnLabel({ kind: "back", days: 14 })).toBe("Back in 14 days");
    expect(reviewReturnLabel({ kind: "learned" })).toBe("Learned");
  });

  it("takes only a shape the server sends: a gap of the schedule, or learned", () => {
    expect(isReviewReturn({ kind: "back", days: 3 })).toBe(true);
    expect(isReviewReturn({ kind: "learned" })).toBe(true);
    for (const bad of [
      null,
      undefined,
      "Back in 3 days",
      [],
      { kind: "back", days: 2 },
      { kind: "back", days: "3" },
      { kind: "back" },
      { kind: "retired" },
    ]) {
      expect(isReviewReturn(bad)).toBe(false);
    }
  });
});

describe("the gaps the check accepts", () => {
  it("are the schedule's own", async () => {
    const { REVIEW_GAPS_DAYS } = await import("@/lib/ngn/reviewSchedule");
    const { REVIEW_RETURN_GAPS } = await import("./reviewReturn");
    expect([...REVIEW_RETURN_GAPS]).toEqual([...REVIEW_GAPS_DAYS]);
  });
});
