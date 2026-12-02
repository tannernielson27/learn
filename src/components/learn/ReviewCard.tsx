"use client";

import { useActionState, useId } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { SECTION_HEADING_CLASSES } from "@/components/ui/PageHeader";
import { reviewDueLine, reviewWaitingLine, type ReviewCardState } from "@/lib/learn/reviewCard";

export type StartReviewState = { error: string | null };

export interface ReviewCardProps {
  card: ReviewCardState;
  /** The Server Action that starts a sitting of the student's due questions and opens it. */
  start: (previous: StartReviewState) => Promise<StartReviewState>;
}

/**
 * The Review card on the student home (#628): the questions this student missed, back when they
 * are due (ADR 0019). How many are due today, with Start; when nothing is, the day the next one
 * comes back; a plain notice when the count did not load. On for every student, with no setting,
 * and nothing else: no streak, no badge, no count of days. The home draws no card at all when the
 * list is empty (`homeSections`).
 */
export function ReviewCard({ card, start }: ReviewCardProps) {
  const [state, run, pending] = useActionState(start, { error: null });
  const lineId = useId();
  return (
    <section aria-labelledby="review-heading">
      <h2 id="review-heading" className={`mb-3 ${SECTION_HEADING_CLASSES}`}>
        Review
      </h2>
      {card.kind === "failed" ? (
        <Notice>Your review did not load. Reload the page.</Notice>
      ) : (
        <div className="flex flex-col gap-3 rounded-md border border-line-field bg-surface-1 p-4 sm:p-5">
          {card.kind === "due" ? (
            <>
              <p id={lineId} className="text-lg leading-snug font-semibold text-ink-1">
                {reviewDueLine(card.count)}
              </p>
              <form action={run} className="flex flex-col gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  block
                  className="sm:w-auto sm:self-start"
                  aria-describedby={lineId}
                  disabled={pending}
                >
                  {pending ? "Starting review" : "Start"}
                </Button>
                {state.error ? <Notice role="alert">{state.error}</Notice> : null}
              </form>
            </>
          ) : (
            <p className="text-ink-1">{reviewWaitingLine(card.next)}</p>
          )}
        </div>
      )}
    </section>
  );
}
