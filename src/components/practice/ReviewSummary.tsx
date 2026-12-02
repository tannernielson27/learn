"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { StartReviewState } from "@/components/learn/ReviewCard";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { SECTION_HEADING_CLASSES } from "@/components/ui/PageHeader";
import type { ResultRow } from "@/lib/assignments/resultsSummary";
import { STUDENT_HOME } from "@/lib/classes/classes";
import type { ReviewReturn } from "@/lib/practice/reviewReturn";

/** What the server read once the sitting was done: how many more are due, and the next day. */
export interface ReviewNext {
  /** Questions due now beyond this sitting. */
  more: number;
  /** The day the next one not yet due comes back ("Thursday"); null when none is waiting. */
  next: string | null;
}

export interface ReviewSummaryProps {
  rows: readonly ResultRow[];
  /** When each question comes back, in the rows' order; undefined where the server said nothing. */
  returns: readonly (ReviewReturn | undefined)[];
  /** Null when the read failed: then nothing is said about what comes next. */
  next: ReviewNext | null;
  /** "Review more": the Review card's Start. */
  reviewMore: (previous: StartReviewState) => Promise<StartReviewState>;
  /** Opens the sitting's answers again in the player. */
  onReview: () => void;
}

/**
 * The end of a review sitting (#628): how many were right, how many are coming back (and how many
 * are learned), and when the next one is due, or "Review more" when more are due now. Plain
 * statements, the same whatever the result: no streak, no badge, no celebration. A count that
 * would be a guess (a right answer reopened after a reload has no line) is left out.
 */
export function ReviewSummary({ rows, returns, next, reviewMore, onReview }: ReviewSummaryProps) {
  const [state, run, pending] = useActionState(reviewMore, { error: null });
  const right = rows.filter((row) => row.verdict === "full").length;
  const known = returns.length === rows.length && returns.every((each) => each !== undefined);
  const back = returns.filter((each) => each?.kind === "back").length;
  const learned = returns.filter((each) => each?.kind === "learned").length;

  return (
    <section
      aria-labelledby="review-finished"
      className="mx-auto flex max-w-xl flex-col gap-6 pb-40 md:pb-0"
    >
      <div className="flex flex-col gap-2">
        <h2 id="review-finished" className={SECTION_HEADING_CLASSES}>
          Review finished
        </h2>
        <p className="tabular text-2xl font-semibold text-ink-1">{`${right} of ${rows.length} right`}</p>
        {known ? (
          <ul className="flex flex-col gap-1 text-ink-1">
            {back > 0 ? <li>{`${back} coming back`}</li> : null}
            {learned > 0 ? <li>{`${learned} learned`}</li> : null}
          </ul>
        ) : null}
      </div>
      {next === null ? null : next.more > 0 ? (
        <form action={run} className="flex flex-col gap-2">
          <p className="text-ink-1">{`${next.more} more to review today`}</p>
          <Button type="submit" variant="primary" size="lg" block disabled={pending}>
            {pending ? "Starting review" : "Review more"}
          </Button>
          {state.error ? <Notice role="alert">{state.error}</Notice> : null}
        </form>
      ) : (
        <p className="text-ink-1">
          {next.next === null ? "Nothing else is waiting." : `Next: ${next.next}.`}
        </p>
      )}
      <div className="flex flex-col gap-2.5">
        <Link href={STUDENT_HOME} className={buttonClasses({ variant: "secondary", block: true })}>
          Back to your classes
        </Link>
        <Button variant="ghost" onClick={onReview}>
          Look at your answers again
        </Button>
      </div>
    </section>
  );
}
