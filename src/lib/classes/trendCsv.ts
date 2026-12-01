import { toCsv, type CsvCell } from "@/lib/live/csv";
import { reportCsvFilename } from "@/lib/live/reportCsv";
import { CLIENT_NEEDS, type ClientNeed } from "@/lib/ngn/tags";
import { CJMM_STEP_LABELS } from "@/lib/ngn/types";
import type { ClassProgressTrend, ClassTrendRow, TrendGroup } from "@/lib/supabase/classProgress";
import { byOccurrence } from "./progress";
import { FEW_ANSWERS_STUDENTS, NO_CATEGORY_LABEL } from "./trend";

/** Two decimal places, as a number, so the spreadsheet can still add it up. */
const round2 = (value: number): number => Math.round(value * 100) / 100;

const CATEGORY_ORDER: readonly (ClientNeed | null)[] = [...CLIENT_NEEDS, null];

const KIND_LABELS = { session: "Live session", assignment: "Assignment" } as const;

/** Steps 1 to 6, then the categories in test plan order with No category last. */
function groupPlace(group: TrendGroup): number {
  return group.kind === "step" ? group.step : 10 + CATEGORY_ORDER.indexOf(group.category);
}

function groupCells(group: TrendGroup): [string, string] {
  return group.kind === "step"
    ? ["Clinical judgment step", `Step ${group.step}: ${CJMM_STEP_LABELS[group.step]}`]
    : ["Client needs category", group.category ?? NO_CATEGORY_LABEL];
}

const fewText = (students: number) => (students < FEW_ANSWERS_STUDENTS ? "Yes" : "No");

/**
 * The class over time as CSV (#619), beside the progress grid's: one row per clinical judgment
 * step and per client needs category at each ended live session and closed assignment, step 1
 * first and each group oldest first, then the whole term per category, every category listed
 * whether covered or not. The percent is a number; "Few answers" says when fewer than five
 * students are behind it. Escaping and the formula-injection guard are `toCsv`'s.
 */
export function classTrendCsv(trend: ClassProgressTrend): string {
  const header: CsvCell[] = [
    "Group",
    "Name",
    "Activity type",
    "Activity",
    "Date",
    "Students",
    "Answers",
    "Class percent",
    "Few answers",
  ];
  const byGroupThenTime = (a: ClassTrendRow, b: ClassTrendRow) =>
    groupPlace(a.group) - groupPlace(b.group) ||
    byOccurrence(
      { occurredAt: a.occurredAt, kind: a.kind, id: a.activityId },
      { occurredAt: b.occurredAt, kind: b.kind, id: b.activityId },
    );
  const rows = [...trend.rows]
    .sort(byGroupThenTime)
    .map((row): CsvCell[] => [
      ...groupCells(row.group),
      KIND_LABELS[row.kind],
      row.title,
      row.occurredAt.slice(0, 10),
      row.students,
      row.answers,
      row.percent === null ? null : round2(row.percent),
      fewText(row.students),
    ]);
  const term = CATEGORY_ORDER.map((category): CsvCell[] => {
    const held = trend.term.find((row) => row.category === category);
    const covered = held !== undefined && held.answers > 0;
    return [
      ...groupCells({ kind: "category", category }),
      null,
      "Whole term",
      null,
      covered ? held.students : 0,
      covered ? held.answers : 0,
      covered && held.percent !== null ? round2(held.percent) : null,
      covered ? fewText(held.students) : null,
    ];
  });
  return toCsv([header, ...rows, ...term]);
}

/** `nur-310-over-time-2026-10-27.csv`: the class's name made safe for the header, and the day. */
export function classTrendCsvFilename(className: string, now: Date): string {
  return reportCsvFilename(`${className} over time`, now.toISOString());
}
