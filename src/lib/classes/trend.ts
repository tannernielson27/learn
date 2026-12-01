import { formatPercent } from "@/lib/live/reportFormat";
import { CLIENT_NEEDS, type ClientNeed } from "@/lib/ngn/tags";
import { CJMM_STEP_LABELS, type CjmmStep } from "@/lib/ngn/types";
import type { ClassProgressTrend, ClassTrendRow } from "@/lib/supabase/classProgress";
import { byOccurrence, type ActivityKind } from "./progress";

/**
 * A class over time (#619): for each clinical judgment step, the class's percent at each ended
 * live session and closed assignment in date order, its first and latest figure and the change in
 * words; the weakest step now; and the class's all-term figure per client needs category, weakest
 * first. Built from what `class_progress_trend` (#618) returned to the class's own teacher. Pure:
 * no React, no Next, no Supabase. The section that draws it only draws.
 *
 * A point drawn from fewer than `FEW_ANSWERS_STUDENTS` students is marked "few answers" and left
 * out of the change, so one small make-up session cannot swing the words. Dates are written by the
 * caller's formatter, the app's own (`formatSessionDate`), so they read as the grid's do.
 */

/** Fewer students than this behind a point, and it is marked and left out of the change. */
export const FEW_ANSWERS_STUDENTS = 5;

/** Scored activities a class needs before its trend is drawn. */
export const TREND_MIN_ACTIVITIES = 2;

export const TREND_EMPTY_TEXT = "Trends appear after two live sessions or assignments.";
export const NOT_COVERED_TEXT = "Not covered yet";
export const NO_CATEGORY_LABEL = "No category";
export const FEW_ANSWERS_TEXT = "few answers";

export interface TrendActivity {
  kind: ActivityKind;
  id: string;
  title: string;
  /** A live session's start; an assignment's close. */
  occurredAt: string;
}

/** The class's figure for one step at one activity. */
export interface TrendPoint {
  activityId: string;
  kind: ActivityKind;
  title: string;
  occurredAt: string;
  /** 0-100; null when every answer at the step was worth nothing. */
  percent: number | null;
  students: number;
  answers: number;
  /** Drawn from fewer than five students: marked, and left out of the change. */
  few: boolean;
}

export interface StepTrend {
  step: CjmmStep;
  label: string;
  /** Only the activities that asked something at this step, oldest first. */
  points: TrendPoint[];
  /** The first and latest points with a percent; null when there is none. */
  first: TrendPoint | null;
  latest: TrendPoint | null;
  /** Whole points, latest minus first of the points with enough answers; null when not two. */
  change: number | null;
  /** "Up 12 points since Sep 3, 2026", or why there is no change to say. */
  changeText: string;
}

export interface CategoryTrend {
  /** Null is "No category": a question with no client needs tag. */
  category: ClientNeed | null;
  label: string;
  /** Any answer in the category this term. */
  covered: boolean;
  answers: number;
  students: number;
  percent: number | null;
  /** The percent in words, or "Not covered yet". */
  text: string;
}

export interface LowestStep {
  step: CjmmStep;
  label: string;
  percent: number;
  few: boolean;
}

export interface ClassTrend {
  /** Oldest first. */
  activities: TrendActivity[];
  /** At least two scored activities: enough to draw a trend. */
  enough: boolean;
  /** Always the six steps, step 1 first. */
  steps: StepTrend[];
  /** The step with the lowest latest figure; null when no step has one. */
  lowest: LowestStep | null;
  /** "Lowest now: Prioritize Hypotheses, 58%". */
  lowestText: string | null;
  /** The eight categories and No category, weakest first, those never covered last. */
  categories: CategoryTrend[];
}

const STEPS: readonly CjmmStep[] = [1, 2, 3, 4, 5, 6];

/** The test plan's order, No category last: the tie-break and the order of those not covered. */
const CATEGORY_ORDER: readonly (ClientNeed | null)[] = [...CLIENT_NEEDS, null];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Up 12 points since Sep 3, 2026"; `since` is the first figure's date, in words. */
export function changeText(change: number, since: string): string {
  if (change === 0) return `No change since ${since}`;
  const size = plural(Math.abs(change), "point", "points");
  return `${change > 0 ? "Up" : "Down"} ${size} since ${since}`;
}

function toPoint(row: ClassTrendRow): TrendPoint {
  return {
    activityId: row.activityId,
    kind: row.kind,
    title: row.title,
    occurredAt: row.occurredAt,
    percent: row.percent,
    students: row.students,
    answers: row.answers,
    few: row.students < FEW_ANSWERS_STUDENTS,
  };
}

const scored = (point: TrendPoint): point is TrendPoint & { percent: number } =>
  point.percent !== null;

/** The change between whole percents, so the words agree with the figures drawn beside them. */
const pointsBetween = (from: number, to: number) => Math.round(to) - Math.round(from);

function stepTrend(
  step: CjmmStep,
  points: TrendPoint[],
  formatDate: (iso: string) => string,
): StepTrend {
  const withPercent = points.filter(scored);
  const reliable = withPercent.filter((point) => !point.few);
  const base = {
    step,
    label: CJMM_STEP_LABELS[step],
    points,
    first: withPercent[0] ?? null,
    latest: withPercent.at(-1) ?? null,
  };
  const from = reliable[0];
  const to = reliable.at(-1);
  if (reliable.length >= 2 && from && to) {
    const change = pointsBetween(from.percent, to.percent);
    return { ...base, change, changeText: changeText(change, formatDate(from.occurredAt)) };
  }
  const why =
    points.length === 0
      ? "No answers at this step yet"
      : withPercent.length === 0
        ? "No scored answers at this step yet"
        : withPercent.length === 1
          ? "Only one figure so far"
          : "Too few answers to compare yet";
  return { ...base, change: null, changeText: why };
}

function lowestStep(steps: readonly StepTrend[]): LowestStep | null {
  let lowest: LowestStep | null = null;
  for (const step of steps) {
    const latest = step.latest;
    if (latest?.percent === null || latest?.percent === undefined) continue;
    if (lowest === null || latest.percent < lowest.percent) {
      lowest = { step: step.step, label: step.label, percent: latest.percent, few: latest.few };
    }
  }
  return lowest;
}

/** "Lowest now: Prioritize Hypotheses, 58%", with "(few answers)" when that figure is one. */
export function lowestText(lowest: LowestStep): string {
  const few = lowest.few ? ` (${FEW_ANSWERS_TEXT})` : "";
  return `Lowest now: ${lowest.label}, ${formatPercent(lowest.percent)}${few}`;
}

function categories(input: ClassProgressTrend): CategoryTrend[] {
  const rows = CATEGORY_ORDER.map((category): CategoryTrend => {
    const held = input.term.find((row) => row.category === category);
    const covered = held !== undefined && held.answers > 0;
    const percent = covered ? held.percent : null;
    return {
      category,
      label: category ?? NO_CATEGORY_LABEL,
      covered,
      answers: covered ? held.answers : 0,
      students: covered ? held.students : 0,
      percent,
      text: covered ? formatPercent(percent) : NOT_COVERED_TEXT,
    };
  });
  // Weakest first; a covered category with no percent after those with one; never covered last.
  const rank = (row: CategoryTrend) => (!row.covered ? 2 : row.percent === null ? 1 : 0);
  const place = (row: CategoryTrend) => CATEGORY_ORDER.indexOf(row.category);
  return rows.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.percent !== null && b.percent !== null ? a.percent - b.percent : 0) ||
      place(a) - place(b),
  );
}

export function buildClassTrend(
  input: ClassProgressTrend,
  formatDate: (iso: string) => string,
): ClassTrend {
  const activities = new Map<string, TrendActivity>();
  for (const row of input.rows) {
    if (!activities.has(row.activityId)) {
      activities.set(row.activityId, {
        kind: row.kind,
        id: row.activityId,
        title: row.title,
        occurredAt: row.occurredAt,
      });
    }
  }
  const ordered = [...activities.values()].sort(byOccurrence);
  const place = new Map(ordered.map((activity, index) => [activity.id, index]));

  const steps = STEPS.map((step) =>
    stepTrend(
      step,
      input.rows
        .filter((row) => row.group.kind === "step" && row.group.step === step)
        .sort((a, b) => (place.get(a.activityId) ?? 0) - (place.get(b.activityId) ?? 0))
        .map(toPoint),
      formatDate,
    ),
  );
  const lowest = lowestStep(steps);
  return {
    activities: ordered,
    enough: ordered.length >= TREND_MIN_ACTIVITIES,
    steps,
    lowest,
    lowestText: lowest && lowestText(lowest),
    categories: categories(input),
  };
}
