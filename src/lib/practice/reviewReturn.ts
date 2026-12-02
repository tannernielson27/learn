/**
 * When a question answered in review comes back (#628): the one line a student reads under each
 * review answer, "Back in 3 days" or "Learned". The value is worked out on the server, from the
 * schedule's own rules (`reviewAnswer.ts`, ADR 0019), and sent beside the reveal; this module only
 * names it and checks its shape, so a student's screen may import it. No key, no scoring.
 */
import type { ReviewGap } from "@/lib/ngn/reviewSchedule";

/** Waiting out one of the schedule's gaps from this answer, or retired as learned. */
export type ReviewReturn = { kind: "back"; days: ReviewGap } | { kind: "learned" };

// The schedule's gaps, restated as a check on what arrives over the wire. A test pins them to
// `REVIEW_GAPS_DAYS`, so they cannot drift; importing them would pull the schedule into the bundle.
const GAPS: readonly number[] = [1, 3, 7, 14];
export const REVIEW_RETURN_GAPS = GAPS;

export function reviewReturnLabel(value: ReviewReturn): string {
  if (value.kind === "learned") return "Learned";
  return value.days === 1 ? "Back tomorrow" : `Back in ${value.days} days`;
}

export function isReviewReturn(value: unknown): value is ReviewReturn {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { kind, days } = value as Record<string, unknown>;
  if (kind === "learned") return true;
  return kind === "back" && typeof days === "number" && GAPS.includes(days);
}
