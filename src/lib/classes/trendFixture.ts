import type { ClientNeed } from "@/lib/ngn/tags";
import type { CjmmStep } from "@/lib/ngn/types";
import type {
  ClassProgressTrend,
  ClassTermCategoryRow,
  ClassTrendRow,
} from "@/lib/supabase/classProgress";
import { CLASS_PAGE_FIXTURE_ASSIGNMENTS } from "./classPageFixture";
import { PROGRESS_FIXTURE_SESSIONS } from "./classProgressFixture";

/**
 * The class page fixture's class as `class_progress_trend` would return it (#618, #619): its three
 * ended live sessions and its one closed assignment, in date order, by clinical judgment step, and
 * its all-term figures by client needs category. It drives the trend unit tests, the Over time
 * section's component tests and the gallery's screenshots. Every figure is made up.
 *
 * The figures are a fuller class's than the grid's four students, so the screenshot shows real
 * rows and not only "few answers" marks: about 22 students answer each activity. By hand:
 * Prioritize Hypotheses slides from 64% to 58% and is lowest now; Evaluate Outcomes' first figure
 * is from three students, so it is marked and left out of its change; Take Action was not asked in
 * the first live session; Psychosocial Integrity and Basic Care and Comfort were never covered.
 */

const [s1, s2, s3] = PROGRESS_FIXTURE_SESSIONS;
const [closed] = CLASS_PAGE_FIXTURE_ASSIGNMENTS;

/** The four activities, oldest first: the closed assignment falls between the second and third. */
export const TREND_FIXTURE_ACTIVITIES = [
  { kind: "session", id: s1.id, title: s1.title, occurredAt: s1.openedAt },
  { kind: "session", id: s2.id, title: s2.title, occurredAt: s2.openedAt },
  { kind: "assignment", id: closed.id, title: closed.title, occurredAt: closed.closesAt },
  { kind: "session", id: s3.id, title: s3.title, occurredAt: s3.openedAt },
] as const;

const STUDENTS = 22;

/** Per step, the class percent at each activity in order; null where the step was not asked. */
const STEP_FIGURES: Record<CjmmStep, readonly (number | null)[]> = {
  1: [62, 68, 71, 74],
  2: [55, 60, 63, 66],
  3: [64, 61, 59, 58],
  4: [70, 66, 72, 69],
  5: [null, 59, 65, 67],
  6: [40, 72, null, 70],
};

/** Evaluate Outcomes in the first live session: three students only. */
const FEW: Partial<Record<CjmmStep, number>> = { 6: 0 };

const STEPS: readonly CjmmStep[] = [1, 2, 3, 4, 5, 6];

const rows: ClassTrendRow[] = TREND_FIXTURE_ACTIVITIES.flatMap((activity, index) =>
  STEPS.flatMap((step): ClassTrendRow[] => {
    const percent = STEP_FIGURES[step][index];
    if (percent === null || percent === undefined) return [];
    const students = FEW[step] === index ? 3 : STUDENTS;
    return [
      {
        kind: activity.kind,
        activityId: activity.id,
        title: activity.title,
        occurredAt: activity.occurredAt,
        group: { kind: "step", step },
        students,
        answers: students * 2,
        percent,
      },
    ];
  }),
);

const term = (category: ClientNeed | null, answers: number, percent: number) =>
  ({ category, students: STUDENTS, answers, percent }) satisfies ClassTermCategoryRow;

export const TREND_FIXTURE: ClassProgressTrend = {
  rows,
  term: [
    term("Management of Care", 64, 71),
    term("Safety and Infection Control", 30, 66),
    term("Health Promotion and Maintenance", 12, 74),
    term("Pharmacological and Parenteral Therapies", 40, 54),
    term("Reduction of Risk Potential", 22, 61),
    term("Physiological Adaptation", 51, 63),
    term(null, 8, 68),
  ],
};

/** One activity only: the section says trends need two. */
export const TREND_FIXTURE_ONE: ClassProgressTrend = {
  rows: rows.filter((row) => row.activityId === s1.id),
  term: [term("Management of Care", 10, 64)],
};
