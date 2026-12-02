/**
 * A review run's page (#628): a sitting of the student's due questions, played in the practice
 * player. Decided on the server, as every practice page is.
 *
 * The header comes first and answers only for the student's own review run (`readReviewRun`:
 * filtered by the run and the verified student), so a second student who opens the address gets
 * a 404 and nothing else is read. Then the run's own view, built as a run of missed questions
 * builds it (`loadRunView`, `missed`): every question keyless, the key of only those this run has
 * answered, and a case study's step played on its own with the patient record cut to that step.
 *
 * On a reload, a missed answer reopens saying it comes back tomorrow: any miss in review sends a
 * question to the 1 day gap (ADR 0019), so that much is known from the mark alone. A right answer
 * reopens with no line, since where it went depends on the gap it was at, which the stored row no
 * longer holds.
 */
import type { ReviewRunRead } from "@/lib/supabase/review";
import type { PracticeAnswered, PracticeEntry } from "./entries";
import { loadRunView, type PracticePageStore } from "./page";
import { returnAfterReviewAnswer } from "./reviewAnswer";
import type { PracticeView } from "./view";

export interface ReviewPageStore extends Omit<PracticePageStore, "open"> {
  header(student: string, runId: string): Promise<ReviewRunRead>;
}

export type ReviewPageView =
  { kind: "missing" } | { kind: "failed" } | { kind: "ready"; view: PracticeView };

/** The heading a review run is shown under; a review run has no quiz to be named after. */
export const REVIEW_TITLE = "Review";

function withReturn(answered: PracticeAnswered | null): PracticeAnswered | null {
  if (answered?.kind !== "scored") return answered;
  const { points, maxPoints } = answered.reveal.score;
  // Only a miss: from no state, a full-marks answer gives no line, and its time does not matter.
  const back = returnAfterReviewAnswer(null, { points, maxPoints }, 0);
  return back === null ? answered : { ...answered, reveal: { ...answered.reveal, review: back } };
}

function annotate(entry: PracticeEntry): PracticeEntry {
  return entry.kind === "item" ? { ...entry, answered: withReturn(entry.answered) } : entry;
}

export async function loadReviewPage(
  store: ReviewPageStore,
  student: string,
  runId: string,
): Promise<ReviewPageView> {
  const header = await store.header(student, runId);
  if (!header.ok) return { kind: header.reason === "not_found" ? "missing" : "failed" };
  const page = await loadRunView(
    store,
    student,
    { runId: header.run.runId, bankId: "", bankName: REVIEW_TITLE, seed: header.run.seed },
    true,
  );
  if (page.kind !== "ready") return page;
  return {
    kind: "ready",
    view: { ...page.view, kind: "review", entries: page.view.entries.map(annotate) },
  };
}
