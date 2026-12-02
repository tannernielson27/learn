import type { ReactNode } from "react";
import { DistributionView } from "@/components/live/results/DistributionView";
import { ChoiceBars } from "@/components/live/results/parts";
import { SKELETON_PULSE } from "@/components/ui/Skeleton";
import {
  NEEDS_A_LOOK,
  NO_ANSWERS_YET,
  RESULTS_FAILED,
  RESULTS_HEADING,
  averageText,
  earlierAnswersLine,
  figuresNeedLine,
  flagLines,
  mostChosenWrong,
  mostChosenWrongLine,
  panelStateOf,
  separationFigure,
  separationSentence,
  splitChoices,
  usesText,
} from "@/lib/authoring/questionResults";
import type { QuestionResults } from "@/lib/authoring/questionResultsData";
import type { QuestionStats } from "@/lib/ngn/questionStats";

/** The panel's id, for a link to it from the page. */
export const RESULTS_PANEL_ID = "question-results";
const HEADING_ID = "question-results-heading";

/** Said for a saved question that does not validate, so it has no key to count answers on. */
export const RESULTS_INCOMPLETE = "Results show once this question can be scored.";

function Frame({ children }: { children: ReactNode }) {
  return (
    <section
      id={RESULTS_PANEL_ID}
      aria-labelledby={HEADING_ID}
      // The target of the question page's Go to results link, so focus lands on it.
      tabIndex={-1}
      className="flex min-w-0 scroll-mt-24 flex-col gap-5 rounded-md border border-line bg-surface-1 p-4 sm:p-5"
    >
      <h2 id={HEADING_ID} className="text-lg font-semibold text-ink-1">
        {RESULTS_HEADING}
      </h2>
      {children}
    </section>
  );
}

function SubHeading({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h3 id={id} className="text-sm font-semibold text-ink-1">
      {children}
    </h3>
  );
}

/** The headline figures, each a label and its value in words. */
function Figures({ rows }: { rows: readonly [string, string][] }) {
  return (
    <ul aria-label="Figures" className="flex flex-col gap-1">
      {rows.map(([label, value]) => (
        <li key={label} className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span className="text-sm text-ink-2">{label}</span>
          <span className="tabular text-sm font-medium text-ink-1">{value}</span>
        </li>
      ))}
    </ul>
  );
}

function Lines({ lines }: { lines: readonly (string | null)[] }) {
  const said = lines.filter((line): line is string => line !== null);
  if (said.length === 0) return null;
  return (
    <>
      {said.map((line) => (
        <p key={line} className="text-sm text-ink-2">
          {line}
        </p>
      ))}
    </>
  );
}

function Flags({ stats }: { stats: QuestionStats }) {
  const lines = flagLines(stats);
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-sm border border-line bg-surface-2 p-3">
      <SubHeading id="question-results-look">{NEEDS_A_LOOK}</SubHeading>
      <ul aria-labelledby="question-results-look" className="flex list-disc flex-col gap-1 pl-5">
        {lines.map((line) => (
          <li key={line} className="text-sm text-ink-1">
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Separation({ stats }: { stats: QuestionStats }) {
  const { separation } = stats;
  return (
    <div className="flex flex-col gap-1">
      <SubHeading>Separation</SubHeading>
      {separation.state === "measured" ? (
        <p data-testid="separation-figure" className="tabular text-2xl font-semibold text-ink-1">
          {separationFigure(separation.value)}
        </p>
      ) : null}
      <p className="text-sm text-ink-1">{separationSentence(separation)}</p>
    </div>
  );
}

function AnswersFell({ results }: { results: Extract<QuestionResults, { kind: "read" }> }) {
  const { distribution, choicesCounted, stats } = results;
  if (distribution === null) return null;
  const pulled = mostChosenWrong(distribution);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <SubHeading>How the answers fell</SubHeading>
      <Lines
        lines={[
          pulled ? mostChosenWrongLine(pulled) : null,
          choicesCounted < stats.answers
            ? `From the newest ${choicesCounted} of ${stats.answers} answers.`
            : null,
        ]}
      />
      <DistributionView
        distribution={distribution}
        revealed
        ink="neutral"
        name="How the answers fell"
      />
    </div>
  );
}

/**
 * A question's Results panel (#617), beside the editor: answers, uses and the average; the split
 * of full, partial and no marks; the separation figure with a sentence saying what it means; and
 * how the answers fell, drawn by the live console's own view for the type with the key marked by a
 * check and the word. One neutral ink for every bar, and every figure also in words. Under 20
 * answers only the count and the average show. Teacher-only.
 */
export function QuestionResultsView({ results }: { results: QuestionResults }) {
  if (results.kind === "failed") {
    return (
      <Frame>
        <p className="text-sm text-ink-1">{RESULTS_FAILED}</p>
      </Frame>
    );
  }
  if (results.kind === "incomplete") {
    return (
      <Frame>
        <p className="text-sm text-ink-1">{RESULTS_INCOMPLETE}</p>
      </Frame>
    );
  }
  const state = panelStateOf(results.stats);
  if (state.kind === "empty") {
    return (
      <Frame>
        <p className="text-sm text-ink-1">{NO_ANSWERS_YET}</p>
      </Frame>
    );
  }
  const { stats } = state;
  const earlier = earlierAnswersLine(stats.earlierAnswers);
  if (state.kind === "few") {
    return (
      <Frame>
        <Figures
          rows={[
            ["Answers", String(stats.answers)],
            ["Average", averageText(stats.howHard)],
          ]}
        />
        <Lines lines={[figuresNeedLine(stats.answers), earlier]} />
      </Frame>
    );
  }
  return (
    <Frame>
      <Flags stats={stats} />
      <Figures
        rows={[
          ["Answers", String(stats.answers)],
          ["Uses", usesText(stats.uses)],
          ["Average", averageText(stats.howHard)],
        ]}
      />
      <Lines lines={[earlier]} />
      <div className="flex flex-col gap-3">
        <SubHeading>Marks</SubHeading>
        <ChoiceBars
          label="Marks"
          choices={splitChoices(stats.split)}
          total={stats.answers}
          revealed={false}
        />
      </div>
      <Separation stats={stats} />
      <AnswersFell results={results} />
    </Frame>
  );
}

/** The panel once the question's results are back. */
export async function QuestionResultsPanel({ read }: { read: Promise<QuestionResults> }) {
  return <QuestionResultsView results={await read} />;
}

/** The panel while its results stream: its heading, and one status line for a screen reader. */
export function QuestionResultsPending() {
  return (
    <Frame>
      <div role="status" className="flex flex-col gap-2">
        <span className="sr-only">Loading results</span>
        <span
          aria-hidden="true"
          className={`block h-4 w-40 rounded-sm bg-surface-2 ${SKELETON_PULSE}`}
        />
        <span
          aria-hidden="true"
          className={`block h-4 w-28 rounded-sm bg-surface-2 ${SKELETON_PULSE}`}
        />
      </div>
    </Frame>
  );
}
