import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PracticePlayer } from "@/components/practice/PracticePlayer";
import type { ReviewNext } from "@/components/practice/ReviewSummary";
import { BackLink } from "@/components/ui/BackLink";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageWidth } from "@/components/ui/PageWidth";
import { isUuid } from "@/lib/authoring/ids";
import { STUDENT_HOME } from "@/lib/classes/classes";
import { DEFAULT_CLASS_TIME_ZONE } from "@/lib/classes/timeZone";
import { requireStudent } from "@/lib/classes/viewer";
import { nextReviewDay } from "@/lib/learn/reviewCard";
import { REVIEW_TITLE, loadReviewPage } from "@/lib/practice/reviewPage";
import { reviewPageStore } from "@/lib/practice/store";
import { myClasses } from "@/lib/supabase/classInvites";
import { readMyReviewDue, type ReviewDue } from "@/lib/supabase/review";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { startReviewAction } from "../actions";

export const metadata: Metadata = { title: REVIEW_TITLE };

/** What the end of the sitting says comes next; null when the count did not load. */
function nextOf(due: ReviewDue | null, now: number, zone: string): ReviewNext | null {
  if (due === null) return null;
  const next = due.nextDueAt === null ? null : nextReviewDay(due.nextDueAt, now, zone);
  return { more: due.due, next };
}

/**
 * A review sitting (#628): up to ten of the questions this student missed, back when they are due,
 * played one at a time in the practice player. `loadReviewPage` decides everything on the server:
 * the run must be this student's own review run (a 404 otherwise, the same for a second student
 * who opens the address), and its questions arrive keyless, with the key of only those it has
 * answered. Each answer goes through `POST /api/practice/answer`, which returns that question's
 * key and when it comes back. Review is never graded and never counts toward the steps.
 *
 * Beside the run, the student's own count (`my_review_due`) is read for the end of the sitting:
 * how many more are due, and the day the next one comes back, by their first class's calendar as
 * on the home. The player reads the page again after the last answer, so it is fresh there.
 */
export default async function ReviewPage({ params }: PageProps<"/learn/review/[runId]">) {
  const { runId } = await params;
  if (!isUuid(runId)) notFound();

  const { supabase, userId } = await requireStudent();
  const now = new Date();
  const [page, due, classes] = await Promise.all([
    loadReviewPage(reviewPageStore(createSupabaseServiceClient()), userId, runId),
    readMyReviewDue(supabase).catch(() => null),
    myClasses(supabase),
  ]);
  if (page.kind === "missing") notFound();
  const zone = classes?.[0]?.timeZone ?? DEFAULT_CLASS_TIME_ZONE;

  return (
    <PageWidth width="wide">
      {page.kind === "failed" ? (
        <>
          <p className="mb-4">
            <BackLink href={STUDENT_HOME}>Back to your classes</BackLink>
          </p>
          <Notice role="alert" live={false}>
            This review did not load. Reload the page.
          </Notice>
        </>
      ) : (
        <>
          <PageHeader
            className="mb-6"
            back={{ href: STUDENT_HOME, label: "Back to your classes" }}
            title={REVIEW_TITLE}
            lead={<p className="text-base">Questions you missed, back to answer again</p>}
          />
          <PracticePlayer
            key={page.view.runId}
            view={page.view}
            reviewNext={nextOf(due, now.getTime(), zone)}
            reviewMore={startReviewAction}
          />
        </>
      )}
    </PageWidth>
  );
}
