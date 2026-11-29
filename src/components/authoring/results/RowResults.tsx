import { SKELETON_PULSE } from "@/components/ui/Skeleton";
import { RESULTS_FAILED, rowResultText, type RowResult } from "@/lib/authoring/questionResults";
import type { QuizResults } from "@/lib/authoring/questionResultsData";

/**
 * A question's results on its row of the quiz page (#617): its answers and its average in one
 * line, then each flag in plain words. Spans only, because the row is a link.
 */
export function RowResultsLine({ row }: { row: RowResult | undefined }) {
  const shown = row ?? { answers: 0, average: null, flags: [] };
  return (
    <span className="flex flex-col gap-0.5 text-sm">
      <span data-testid="question-results" className="tabular text-ink-2">
        {rowResultText(shown)}
      </span>
      {shown.flags.map((flag) => (
        <span key={flag} data-testid="question-flag" className="font-medium text-ink-1">
          {flag}
        </span>
      ))}
    </span>
  );
}

/** The row's results once the quiz's one results read is back; nothing if it failed. */
export async function RowResults({ read, itemId }: { read: Promise<QuizResults>; itemId: string }) {
  const results = await read;
  // The page says once, above the list, that results could not be loaded.
  if (!results.ok) return null;
  return <RowResultsLine row={results.rows[itemId]} />;
}

/**
 * Stands in for the results line while it streams: one still-or-pulsing block the height of the
 * line, so the row does not move when the words arrive. Hidden from a screen reader; the words
 * are read when they come.
 */
export function RowResultsPending() {
  return (
    <span className="flex h-5 items-center">
      <span
        aria-hidden="true"
        className={`block h-3 w-36 rounded-sm bg-surface-2 ${SKELETON_PULSE}`}
      />
    </span>
  );
}

/** Said once over the list when the quiz's results could not be read. */
export async function ResultsFailedNotice({ read }: { read: Promise<QuizResults> }) {
  const results = await read;
  if (results.ok) return null;
  return (
    <p role="status" className="text-sm text-ink-1">
      {RESULTS_FAILED}
    </p>
  );
}
