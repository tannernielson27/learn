import type { ChoiceCount, Distribution } from "@/lib/live/results";
import {
  DOES_NOT_SEPARATE_BELOW,
  MIN_ANSWERS_FOR_FIGURES,
  SEPARATES_BACKWARDS_BELOW,
  type HowHard,
  type QuestionFlag,
  type QuestionStats,
  type Separation,
  type Split,
} from "@/lib/ngn/questionStats";

/**
 * How a question did, in the words a teacher reads on the quiz page and the question page (#617).
 * The figures come from #615 (`src/lib/ngn/questionStats.ts`); this module only says them. The
 * interface says "Average", "Separation" and "Needs a look" (docs/glossary.md); the names the
 * figures have elsewhere are in the teacher guide, once, and nowhere else.
 *
 * Teacher-only: nothing here, or anything that imports it, may reach a student or a phone
 * (`noClientQuestionResults.test.ts`).
 */

/** The quiz page's filter, kept in the address as `look=1`. */
export const NEEDS_A_LOOK = "Needs a look";

/** The panel's heading on the question page. */
export const RESULTS_HEADING = "Results";

export const NO_ANSWERS_YET =
  "No answers yet. Results appear after a live session ends or an assignment closes.";

/** Said in the place of a figure that could not be read. Never an error's own message. */
export const RESULTS_FAILED = "Results could not be loaded. Reload the page to try again.";

/**
 * Each flag in plain words. `separates_backwards` is always raised with `does_not_separate` (it is
 * under both thresholds), so it is said once, as that one; the separation sentence says which way.
 */
export const FLAG_WORDS = {
  too_easy: "Most students got this right",
  too_hard: "Few students got this right",
  does_not_separate: "Did not separate stronger from weaker students",
  wrong_answer_ahead: "A wrong answer was chosen more than the right one",
} as const satisfies Record<Exclude<QuestionFlag, "separates_backwards">, string>;

/** The flags a question raises, in words, each once. None before there are enough answers. */
export function flagLines(stats: Pick<QuestionStats, "flags">): string[] {
  if (stats.flags.state !== "checked") return [];
  return stats.flags.raised.flatMap((flag) =>
    flag === "separates_backwards" ? [] : [FLAG_WORDS[flag]],
  );
}

/** Whether the question is listed under Needs a look: it raises at least one flag. */
export function needsALook(stats: Pick<QuestionStats, "flags">): boolean {
  return flagLines(stats).length > 0;
}

/** A share of points as a whole percent. */
export const percent = (share: number): number => Math.round(share * 100);

/** What a question's row on the quiz page says: its answers, its average and its flags. */
export interface RowResult {
  answers: number;
  /** The average as a whole percent of points, or null with no answers. */
  average: number | null;
  flags: string[];
}

export function rowResult(stats: QuestionStats): RowResult {
  return {
    answers: stats.answers,
    average: stats.howHard.state === "measured" ? percent(stats.howHard.value) : null,
    flags: flagLines(stats),
  };
}

export const answersLabel = (count: number): string =>
  count === 1 ? "1 answer" : `${count} answers`;

/** "24 answers · Average 63%", or "No answers yet". */
export function rowResultText(row: RowResult): string {
  if (row.answers === 0 || row.average === null) return "No answers yet";
  return `${answersLabel(row.answers)} · Average ${row.average}%`;
}

export function averageText(howHard: HowHard): string {
  return howHard.state === "measured" ? `${percent(howHard.value)}%` : "No answers";
}

export const usesText = (count: number): string =>
  count === 1 ? "1 live session or assignment" : `${count} live sessions and assignments`;

/** Separation to two places, with a minus sign rather than a hyphen. */
export function separationFigure(value: number): string {
  const fixed = Math.abs(value).toFixed(2);
  return value < 0 && fixed !== "0.00" ? `−${fixed}` : fixed;
}

/** From here on, a question separates clearly: the usual rule of thumb for this figure. */
export const SEPARATES_CLEARLY_FROM = 0.3;

export function figuresNeedLine(answers: number): string {
  return `Figures need ${MIN_ANSWERS_FOR_FIGURES} answers. This question has ${answers}.`;
}

/** One sentence saying what the separation figure means for this question. */
export function separationSentence(separation: Separation): string {
  switch (separation.state) {
    case "not_enough_answers":
      return figuresNeedLine(separation.answers);
    case "same_score":
      return "Every answer scored the same, so there is nothing to compare.";
    case "no_comparison":
      return "No live session or assignment had enough students who also answered other questions in this quiz.";
    case "measured": {
      const { value } = separation;
      if (value >= SEPARATES_CLEARLY_FROM) {
        return "Students who did well on the rest of the quiz did clearly better on this question.";
      }
      if (value >= DOES_NOT_SEPARATE_BELOW) {
        return "Students who did well on the rest of the quiz did a little better on this question.";
      }
      if (value >= SEPARATES_BACKWARDS_BELOW) {
        return "Students who did well on the rest of the quiz did about as well on this question as everyone else.";
      }
      return "Students who did well on the rest of the quiz did worse on this question than those who did not.";
    }
  }
}

/** "5 earlier answers, from before the answer key changed, are not counted.", or null for none. */
export function earlierAnswersLine(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? "1 earlier answer, from before the answer key changed, is not counted."
    : `${count} earlier answers, from before the answer key changed, are not counted.`;
}

/** The split of marks as choices, so the live results' bars draw it, none of them marked. */
export function splitChoices(split: Split): ChoiceCount[] {
  return [
    { id: "full", label: "Full marks", count: split.full, correct: false },
    { id: "partial", label: "Partial marks", count: split.partial, correct: false },
    { id: "none", label: "No marks", count: split.none, correct: false },
  ];
}

/** What the panel shows: nothing yet, the count and the average only, or every figure. */
export type PanelState =
  | { kind: "empty" }
  | { kind: "few"; stats: QuestionStats }
  | { kind: "full"; stats: QuestionStats };

export function panelStateOf(stats: QuestionStats): PanelState {
  if (stats.answers === 0 && stats.earlierAnswers === 0) return { kind: "empty" };
  if (stats.answers < MIN_ANSWERS_FOR_FIGURES) return { kind: "few", stats };
  return { kind: "full", stats };
}

/** The wrong choice picked most often, where it sits (a blank, a row, a slot) and of how many. */
export interface PulledMost {
  label: string;
  /** The blank, row or slot it is in; null for a question with one list of options. */
  group: string | null;
  count: number;
  total: number;
}

function groupsOf(
  distribution: Distribution,
): { group: string | null; choices: readonly ChoiceCount[] }[] {
  switch (distribution.kind) {
    case "options":
      return [{ group: null, choices: distribution.options }];
    case "grid":
      return distribution.rows.map((row) => ({ group: row.label, choices: row.cells }));
    case "blanks":
    case "pairs":
      return distribution.blanks.map((blank) => ({ group: blank.label, choices: blank.choices }));
    case "slots":
      return distribution.slots.map((slot) => ({ group: slot.label, choices: slot.choices }));
    case "order":
      // Positions, not options: every step is right somewhere, so no answer is simply wrong.
      return [];
  }
}

/** The wrong answer chosen most, or null when no wrong answer was chosen. The first wins a tie. */
export function mostChosenWrong(distribution: Distribution): PulledMost | null {
  let best: PulledMost | null = null;
  for (const { group, choices } of groupsOf(distribution)) {
    for (const choice of choices) {
      if (choice.correct || choice.count === 0) continue;
      if (best === null || choice.count > best.count) {
        best = { label: choice.label, group, count: choice.count, total: distribution.responded };
      }
    }
  }
  return best;
}

export function mostChosenWrongLine(pulled: PulledMost): string {
  const where = pulled.group === null ? "" : ` (${pulled.group})`;
  return `The wrong answer chosen most: “${pulled.label}”${where}, by ${pulled.count} of ${pulled.total} answers.`;
}
