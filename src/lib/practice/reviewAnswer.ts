/**
 * The server's half of "Back in 3 days" (#628): what one review answer does to its question,
 * worked out by the schedule's own rules (`nextReviewState`, ADR 0019) from the state the server
 * read before the answer was recorded. The database applies the same answer to the stored row in
 * the statement that records it (`record_practice_response`, by `private.review_next`, which
 * mirrors the same rules case for case), so the line and the row agree; the browser never works
 * out a schedule.
 */
import { nextReviewState, type ReviewState } from "@/lib/ngn/reviewSchedule";
import type { ReviewReturn } from "./reviewReturn";

/** Whether the run is a review run, and if it is, the question's state before this answer. */
export type ReviewBefore = { inReview: false } | { inReview: true; state: ReviewState | null };

export function reviewReturnOf(state: ReviewState | null): ReviewReturn | null {
  if (state === null) return null;
  return state.kind === "retired" ? { kind: "learned" } : { kind: "back", days: state.gapDays };
}

/**
 * Where a question answered in review stands after the answer: back after a gap, or learned. Null
 * when the answer leaves it as it was (full marks on a question not yet due, or one the server did
 * not find on the list), and for anything the schedule refuses: nothing is said rather than a
 * guess.
 */
export function returnAfterReviewAnswer(
  before: ReviewState | null,
  mark: { points: number; maxPoints: number },
  answeredAt: number,
): ReviewReturn | null {
  try {
    const next = nextReviewState(before, { where: "review", mark, answeredAt });
    return next === before ? null : reviewReturnOf(next);
  } catch {
    return null;
  }
}
