/**
 * What the Review card on the student home says (#628), from the student's own count
 * (`my_review_due`: how many are due now, and when the next one falls due). Pure: no React, Next
 * or Supabase, and no clock of its own; `now` is handed in.
 *
 *   - something due: "5 questions to review today", with Start;
 *   - nothing due but some waiting: "Nothing to review today. Next: Thursday.";
 *   - nothing on the list (or only learned questions): no card;
 *   - the read failed: the card says it did not load, and the rest of the home is untouched.
 *
 * A day is named by the calendar of the student's class (the zone a due time on the home is shown
 * in), since the schedule itself counts 24 hours from each answer and has no calendar (ADR 0019,
 * "Risks accepted").
 */
import { isKnownTimeZone } from "@/lib/classes/timeZone";

/** The student's count as `readMyReviewDue` returns it. */
export interface ReviewCount {
  due: number;
  nextDueAt: string | null;
}

export type ReviewCardState =
  { kind: "due"; count: number } | { kind: "waiting"; next: string } | { kind: "failed" };

const DAY_MS = 24 * 60 * 60 * 1000;
/** Within this many days the weekday alone is clear; past it, the date. */
const WEEKDAY_SPAN = 6;

/** The calendar day of an instant in a zone, as a whole number of days since the epoch. */
function dayNumber(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date(instant));
  const part = (type: string) => Number(parts.find((each) => each.type === type)?.value);
  return Math.round(Date.UTC(part("year"), part("month") - 1, part("day")) / DAY_MS);
}

/**
 * The day the next question comes back, by the class's calendar: "later today", "tomorrow", a
 * weekday within the week, then a date ("9 December"). Null for a time that cannot be read.
 */
export function nextReviewDay(iso: string, now: number, zone: string): string | null {
  const instant = Date.parse(iso);
  if (!Number.isFinite(instant)) return null;
  const timeZone = isKnownTimeZone(zone) ? zone : "UTC";
  const days = dayNumber(instant, timeZone) - dayNumber(now, timeZone);
  if (days <= 0) return "later today";
  if (days === 1) return "tomorrow";
  const date = new Date(instant);
  if (days <= WEEKDAY_SPAN) {
    return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(date);
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    day: "numeric",
    month: "long",
  }).formatToParts(date);
  const part = (type: string) => parts.find((each) => each.type === type)?.value ?? "";
  return `${part("day")} ${part("month")}`;
}

/** Null when there is no card: nothing on the list, or only learned questions. */
export function reviewCard(
  count: ReviewCount | null,
  now: number,
  zone: string,
): ReviewCardState | null {
  if (count === null) return { kind: "failed" };
  if (count.due > 0) return { kind: "due", count: count.due };
  if (count.nextDueAt === null) return null;
  const next = nextReviewDay(count.nextDueAt, now, zone);
  return next === null ? null : { kind: "waiting", next };
}

export function reviewDueLine(count: number): string {
  return `${count} ${count === 1 ? "question" : "questions"} to review today`;
}

export function reviewWaitingLine(next: string): string {
  return next === "later today"
    ? "Nothing to review now. Next: later today."
    : `Nothing to review today. Next: ${next}.`;
}
