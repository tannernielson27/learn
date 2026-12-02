import { describe, expect, it } from "vitest";
import { DAY_MS, type ReviewState } from "@/lib/ngn/reviewSchedule";
import { returnAfterReviewAnswer, reviewReturnOf } from "./reviewAnswer";

const NOW = Date.UTC(2026, 11, 2, 15, 0, 0);
const RIGHT = { points: 1, maxPoints: 1 };
const PARTIAL = { points: 1, maxPoints: 2 };
const WRONG = { points: 0, maxPoints: 1 };
const due = (gapDays: 1 | 3 | 7 | 14): ReviewState => ({
  kind: "waiting",
  gapDays,
  dueAt: NOW - 60_000,
});

describe("when a review answer brings its question back (#628, ADR 0019)", () => {
  it("moves a due question up the ladder on full marks, from this answer", () => {
    expect(returnAfterReviewAnswer(due(1), RIGHT, NOW)).toEqual({ kind: "back", days: 3 });
    expect(returnAfterReviewAnswer(due(3), RIGHT, NOW)).toEqual({ kind: "back", days: 7 });
    expect(returnAfterReviewAnswer(due(7), RIGHT, NOW)).toEqual({ kind: "back", days: 14 });
  });

  it("retires a due question at the 14 day gap as learned", () => {
    expect(returnAfterReviewAnswer(due(14), RIGHT, NOW)).toEqual({ kind: "learned" });
  });

  it("sends any miss back to the 1 day gap, partial credit included", () => {
    for (const gap of [1, 3, 7, 14] as const) {
      expect(returnAfterReviewAnswer(due(gap), WRONG, NOW)).toEqual({ kind: "back", days: 1 });
      expect(returnAfterReviewAnswer(due(gap), PARTIAL, NOW)).toEqual({ kind: "back", days: 1 });
    }
    expect(returnAfterReviewAnswer(null, WRONG, NOW)).toEqual({ kind: "back", days: 1 });
  });

  it("says nothing when full marks leaves the question where it was", () => {
    // Not due yet (a stale sitting), or not on the list as far as the server could read.
    const early: ReviewState = { kind: "waiting", gapDays: 3, dueAt: NOW + DAY_MS };
    expect(returnAfterReviewAnswer(early, RIGHT, NOW)).toBeNull();
    expect(returnAfterReviewAnswer(null, RIGHT, NOW)).toBeNull();
    expect(returnAfterReviewAnswer({ kind: "retired", retiredAt: NOW }, RIGHT, NOW)).toBeNull();
  });

  it("says nothing for a mark worth nothing, or a state the schedule refuses", () => {
    expect(returnAfterReviewAnswer(due(1), { points: 0, maxPoints: 0 }, NOW)).toBeNull();
    const broken = { kind: "waiting", gapDays: 2, dueAt: NOW } as unknown as ReviewState;
    expect(returnAfterReviewAnswer(broken, RIGHT, NOW)).toBeNull();
    expect(returnAfterReviewAnswer(due(1), RIGHT, Number.NaN)).toBeNull();
  });

  it("names a state as the line under the answer", () => {
    expect(reviewReturnOf(null)).toBeNull();
    expect(reviewReturnOf({ kind: "retired", retiredAt: NOW })).toEqual({ kind: "learned" });
    expect(reviewReturnOf({ kind: "waiting", gapDays: 7, dueAt: NOW })).toEqual({
      kind: "back",
      days: 7,
    });
  });
});
