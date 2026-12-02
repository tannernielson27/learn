"use server";

import { redirect } from "next/navigation";
import type { StartReviewState } from "@/components/learn/ReviewCard";
import { requireStudent } from "@/lib/classes/viewer";
import { reviewPath } from "@/lib/practice/paths";
import { REVIEW_REFUSALS, startReviewSitting } from "@/lib/practice/review";
import { reviewListStore } from "@/lib/practice/store";
import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * Start on the Review card, and "Review more" at the end of a sitting (#628). The browser names
 * nothing: which questions are due is read on the server for the verified student, the sitting is
 * picked by the schedule's rules (ten at most, the earliest due first), and the database checks
 * every one against that student's own due rows before the run starts. On success the student is
 * taken to the new run. Bound to `useActionState`, which hands it the last state; it needs none.
 */
export async function startReviewAction(): Promise<StartReviewState> {
  const { userId } = await requireStudent();
  const outcome = await startReviewSitting(
    reviewListStore(createSupabaseServiceClient()),
    sharedRateLimitStore(),
    userId,
    Date.now(),
  );
  if (outcome.kind === "started") redirect(reviewPath(outcome.runId));
  return { error: REVIEW_REFUSALS[outcome.kind] };
}
