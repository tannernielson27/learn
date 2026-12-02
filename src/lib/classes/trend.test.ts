import { describe, expect, it } from "vitest";
import { formatSessionDate } from "@/components/live/report/formatDate";
import type {
  ClassProgressTrend,
  ClassTermCategoryRow,
  ClassTrendRow,
} from "@/lib/supabase/classProgress";
import type { CjmmStep } from "@/lib/ngn/types";
import {
  buildClassTrend,
  changeText,
  FEW_ANSWERS_STUDENTS,
  NOT_COVERED_TEXT,
  TREND_EMPTY_TEXT,
} from "./trend";
import { TREND_FIXTURE, TREND_FIXTURE_ACTIVITIES } from "./trendFixture";

const step = (
  activity: { id: string; kind: "session" | "assignment"; title: string; occurredAt: string },
  n: CjmmStep,
  percent: number | null,
  students = 6,
): ClassTrendRow => ({
  kind: activity.kind,
  activityId: activity.id,
  title: activity.title,
  occurredAt: activity.occurredAt,
  group: { kind: "step", step: n },
  students,
  answers: students * 2,
  percent,
});

const A = { id: "a", kind: "session" as const, title: "One", occurredAt: "2026-09-03T15:00:00Z" };
const B = {
  id: "b",
  kind: "assignment" as const,
  title: "Two",
  occurredAt: "2026-09-10T23:00:00Z",
};
const C = { id: "c", kind: "session" as const, title: "Three", occurredAt: "2026-09-17T15:00:00Z" };

const build = (input: ClassProgressTrend) => buildClassTrend(input, formatSessionDate);

describe("buildClassTrend: the activities", () => {
  it("puts the activities in date order, whatever order the rows came in", () => {
    const trend = build({ rows: [step(C, 1, 50), step(A, 1, 40), step(B, 1, 45)], term: [] });
    expect(trend.activities.map((a) => a.id)).toEqual(["a", "b", "c"]);
    expect(trend.steps[0]?.points.map((p) => p.activityId)).toEqual(["a", "b", "c"]);
  });

  it("breaks a tie in time by kind, then id, as the grid does", () => {
    const same = "2026-09-03T15:00:00Z";
    const trend = build({
      rows: [
        step({ ...A, id: "z", occurredAt: same }, 1, 1),
        step({ ...B, id: "y", occurredAt: same }, 1, 2),
        step({ ...A, id: "x", occurredAt: same }, 1, 3),
      ],
      term: [],
    });
    expect(trend.activities.map((a) => a.id)).toEqual(["y", "x", "z"]);
  });

  it("has enough to show only from two scored activities", () => {
    expect(build({ rows: [], term: [] }).enough).toBe(false);
    expect(build({ rows: [step(A, 1, 50), step(A, 2, 60)], term: [] }).enough).toBe(false);
    expect(build({ rows: [step(A, 1, 50), step(B, 2, 60)], term: [] }).enough).toBe(true);
    expect(TREND_EMPTY_TEXT).toBe("Trends appear after two live sessions or assignments.");
  });
});

describe("buildClassTrend: a class with one activity", () => {
  const trend = build({ rows: [step(A, 1, 50), step(A, 3, 70)], term: [] });

  it("is not enough, and still holds the one figure per step", () => {
    expect(trend.enough).toBe(false);
    expect(trend.activities).toHaveLength(1);
    expect(trend.steps[0]?.first?.percent).toBe(50);
    expect(trend.steps[0]?.latest?.percent).toBe(50);
  });

  it("has no change to say", () => {
    expect(trend.steps[0]?.change).toBeNull();
    expect(trend.steps[0]?.changeText).toBe("Only one figure so far");
  });
});

describe("buildClassTrend: one row per step", () => {
  const trend = build({
    rows: [step(A, 3, 70), step(B, 3, 58), step(A, 1, 40), step(B, 1, 52.4)],
    term: [],
  });

  it("always has the six steps, in order, named", () => {
    expect(trend.steps.map((s) => s.step)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(trend.steps[2]?.label).toBe("Prioritize Hypotheses");
  });

  it("gives each step its first and latest figure", () => {
    const [recognize] = trend.steps;
    expect(recognize?.first?.percent).toBe(40);
    expect(recognize?.latest?.percent).toBe(52.4);
  });

  it("says a step with no answers has none", () => {
    expect(trend.steps[1]?.points).toEqual([]);
    expect(trend.steps[1]?.first).toBeNull();
    expect(trend.steps[1]?.changeText).toBe("No answers at this step yet");
  });

  it("says the change in words, with the first figure's date", () => {
    expect(trend.steps[0]?.change).toBe(12);
    expect(trend.steps[0]?.changeText).toBe("Up 12 points since Sep 3, 2026");
    expect(trend.steps[2]?.change).toBe(-12);
    expect(trend.steps[2]?.changeText).toBe("Down 12 points since Sep 3, 2026");
  });

  it("names the weakest step by its latest figure", () => {
    expect(trend.lowest).toMatchObject({ step: 1, percent: 52.4, few: false });
    expect(trend.lowestText).toBe("Lowest now: Recognize Cues, 52%");
  });
});

describe("changeText", () => {
  it("says no change, one point, and many points", () => {
    expect(changeText(0, "Sep 3, 2026")).toBe("No change since Sep 3, 2026");
    expect(changeText(1, "Sep 3, 2026")).toBe("Up 1 point since Sep 3, 2026");
    expect(changeText(-1, "Sep 3, 2026")).toBe("Down 1 point since Sep 3, 2026");
    expect(changeText(7, "Sep 3, 2026")).toBe("Up 7 points since Sep 3, 2026");
  });
});

describe("buildClassTrend: the few-answers rule", () => {
  it("marks a point from fewer than five students", () => {
    expect(FEW_ANSWERS_STUDENTS).toBe(5);
    const trend = build({ rows: [step(A, 1, 40, 4), step(B, 1, 60, 5)], term: [] });
    expect(trend.steps[0]?.points.map((p) => p.few)).toEqual([true, false]);
  });

  it("leaves a few-answers point out of the change", () => {
    const trend = build({
      rows: [step(A, 1, 10, 2), step(B, 1, 40), step(C, 1, 55)],
      term: [],
    });
    // From Two (40) to Three (55), not from One's 10.
    expect(trend.steps[0]?.change).toBe(15);
    expect(trend.steps[0]?.changeText).toBe("Up 15 points since Sep 10, 2026");
    // The first figure drawn is still One's, marked.
    expect(trend.steps[0]?.first).toMatchObject({ activityId: "a", few: true });
  });

  it("has no change when fewer than two points have enough answers", () => {
    const trend = build({ rows: [step(A, 1, 40), step(B, 1, 90, 3)], term: [] });
    expect(trend.steps[0]?.change).toBeNull();
    expect(trend.steps[0]?.changeText).toBe("Too few answers to compare yet");
  });

  it("leaves a point with no percent out of the change, too", () => {
    const trend = build({
      rows: [step(A, 1, 40), step(B, 1, null), step(C, 1, 30)],
      term: [],
    });
    expect(trend.steps[0]?.change).toBe(-10);
    expect(trend.steps[0]?.latest?.percent).toBe(30);
  });

  it("says when the lowest step's latest figure is from few answers", () => {
    const trend = build({
      rows: [step(A, 1, 80), step(B, 1, 70), step(A, 2, 60), step(B, 2, 30, 2)],
      term: [],
    });
    expect(trend.lowest).toMatchObject({ step: 2, few: true });
    expect(trend.lowestText).toBe("Lowest now: Analyze Cues, 30% (few answers)");
  });

  it("names no lowest step when no step has a figure", () => {
    const trend = build({ rows: [step(A, 1, null), step(B, 1, null)], term: [] });
    expect(trend.lowest).toBeNull();
    expect(trend.lowestText).toBeNull();
  });

  it("breaks a tie for lowest by step number", () => {
    const trend = build({
      rows: [step(A, 4, 50), step(B, 4, 50), step(A, 2, 50), step(B, 2, 50)],
      term: [],
    });
    expect(trend.lowest?.step).toBe(2);
  });
});

describe("buildClassTrend: by client needs category", () => {
  const term = (category: ClassTermCategoryRow["category"], percent: number | null, answers = 9) =>
    ({ category, students: 3, answers, percent }) satisfies ClassTermCategoryRow;

  const trend = build({
    rows: [step(A, 1, 50), step(B, 1, 60)],
    term: [
      term("Management of Care", 72),
      term("Pharmacological and Parenteral Therapies", 48),
      term(null, 61),
      term("Physiological Adaptation", null, 2),
    ],
  });

  it("lists the eight categories and No category, weakest first, never covered last", () => {
    expect(trend.categories.map((c) => c.label)).toEqual([
      "Pharmacological and Parenteral Therapies",
      "No category",
      "Management of Care",
      // Answered, but every answer was worth nothing: covered, with no percent.
      "Physiological Adaptation",
      "Safety and Infection Control",
      "Health Promotion and Maintenance",
      "Psychosocial Integrity",
      "Basic Care and Comfort",
      "Reduction of Risk Potential",
    ]);
  });

  it("gives each its answers and percent in words", () => {
    expect(trend.categories[0]).toMatchObject({ answers: 9, percent: 48, text: "48%" });
    expect(trend.categories[3]).toMatchObject({ answers: 2, percent: null, covered: true });
  });

  it("says a category never covered is not covered yet", () => {
    const never = trend.categories.find((c) => c.category === "Basic Care and Comfort");
    expect(never).toMatchObject({ covered: false, answers: 0, percent: null });
    expect(never?.text).toBe(NOT_COVERED_TEXT);
    expect(NOT_COVERED_TEXT).toBe("Not covered yet");
  });

  it("says every category is not covered when nothing has been answered", () => {
    const empty = build({ rows: [], term: [] });
    expect(empty.categories).toHaveLength(9);
    expect(empty.categories.every((c) => !c.covered)).toBe(true);
    expect(empty.categories.at(-1)?.label).toBe("No category");
  });
});

describe("the trend fixture", () => {
  const trend = build(TREND_FIXTURE);

  it("has four activities and names the lowest step", () => {
    expect(trend.activities.map((a) => a.id)).toEqual(TREND_FIXTURE_ACTIVITIES.map((a) => a.id));
    expect(trend.enough).toBe(true);
    expect(trend.lowestText).toBe("Lowest now: Prioritize Hypotheses, 58%");
  });

  it("has a few-answers point and a category never covered", () => {
    expect(trend.steps.some((s) => s.points.some((p) => p.few))).toBe(true);
    expect(trend.categories.some((c) => !c.covered)).toBe(true);
  });
});
