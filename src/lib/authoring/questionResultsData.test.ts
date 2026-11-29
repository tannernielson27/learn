import { beforeEach, describe, expect, it } from "vitest";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { itemSchema, type Item } from "@/lib/ngn/schemas";
import { revealOf } from "@/lib/ngn/submit";
import type { QuestionAnswerRow, QuizQuestionMarkRow } from "@/lib/supabase/questionStatsReads";
import { toItemRow } from "@/lib/supabase/itemRows";
import { roundTrips } from "@/lib/testing/roundTrips";
import { QUIZ_ITEMS_LIMIT, readQuestionResults, readQuizResults } from "./questionResultsData";

/**
 * #617: the results behind the quiz page and the question page. One call per page, and inside
 * it the quiz's questions and its marks are read side by side, as the signed-in teacher.
 */

const BANK = "00000000-0000-4000-8000-0000000000b1";
const Q1 = "00000000-0000-4000-8000-0000000000a1";
const Q2 = "00000000-0000-4000-8000-0000000000a2";
const SESSION = "00000000-0000-4000-8000-0000000000e1";

const mc = itemSchema.parse(FIXTURES.multiple_choice.canonical) as Item & {
  type: "multiple_choice";
};
const key = mc.answerKey.correctOptionId;
const wrong = mc.content.options.find((option) => option.id !== key)!;
const scoredKey = (() => {
  const { answerKey, scoring } = revealOf(mc);
  return { answerKey, scoring };
})();

const itemRows = () => [
  { ...toItemRow(mc), id: Q1 },
  { ...toItemRow(mc), id: Q2 },
  // A draft that does not validate is left out rather than guessed at.
  { ...toItemRow(mc), id: "00000000-0000-4000-8000-0000000000a3", type: "not_a_type" },
];

/** 24 answerers: Q1 right for 4 of them (too hard), Q2 right for all (too easy). */
const marks = (): QuizQuestionMarkRow[] =>
  Array.from({ length: 24 }, (_, n) => [
    {
      use_kind: "live",
      use_id: SESSION,
      used_at: "2026-11-20T15:00:00+00:00",
      answerer: `a${String(n).padStart(2, "0")}`,
      item_id: Q1,
      points: n < 4 ? 1 : 0,
      max_points: 1,
      scored_key: scoredKey,
    },
    {
      use_kind: "live",
      use_id: SESSION,
      used_at: "2026-11-20T15:00:00+00:00",
      answerer: `a${String(n).padStart(2, "0")}`,
      item_id: Q2,
      points: 1,
      max_points: 1,
      scored_key: scoredKey,
    },
  ]).flat() as QuizQuestionMarkRow[];

const answers = (): QuestionAnswerRow[] =>
  marks()
    .filter((row) => row.item_id === Q1)
    .map((row) => ({
      ...row,
      response: { type: "multiple_choice", optionId: Number(row.points) === 1 ? key : wrong.id },
      reveal: revealOf(mc),
    })) as unknown as QuestionAnswerRow[];

let rt = roundTrips();
let asked: { name: string; args?: unknown }[] = [];
let failMarks = false;

const client = {
  from: (table: string) => {
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = (column: string, value: string) => {
      asked.push({ name: `${table}.eq`, args: [column, value] });
      return builder;
    };
    builder.limit = (count: number) => {
      asked.push({ name: `${table}.limit`, args: count });
      return rt.trip(table, { data: itemRows(), error: null });
    };
    return builder;
  },
  rpc: (name: string, args: unknown) => {
    asked.push({ name, args });
    return rt.trip(name, () =>
      failMarks ? { data: null, error: { message: "boom" } } : { data: marks(), error: null },
    );
  },
} as never;

beforeEach(() => {
  rt = roundTrips();
  asked = [];
  failMarks = false;
});

describe("the quiz page's results", () => {
  it("reads the quiz's questions and its marks side by side, once each", async () => {
    const result = await rt.run(() => readQuizResults(client, BANK));
    expect(result.waves).toBe(1);
    expect(rt.log.map((trip) => trip.name).sort()).toEqual(["items", "quiz_question_marks"]);
    expect(asked).toContainEqual({ name: "items.eq", args: ["bank_id", BANK] });
    expect(asked).toContainEqual({ name: "items.limit", args: QUIZ_ITEMS_LIMIT });
    expect(asked.find((a) => a.name === "quiz_question_marks")?.args).toMatchObject({
      target_bank: BANK,
    });
  });

  it("says how each question did, from the marks alone", async () => {
    const run = await rt.run(() => readQuizResults(client, BANK));
    expect(run.ok).toBe(true);
    const result = run.ok ? run.value : null;
    expect(result?.ok).toBe(true);
    if (!result?.ok) return;
    expect(result.rows[Q1]).toEqual({
      answers: 24,
      average: 17,
      flags: ["Few students got this right"],
    });
    expect(result.rows[Q2]).toEqual({
      answers: 24,
      average: 100,
      flags: ["Most students got this right"],
    });
    expect([...result.needsALook].sort()).toEqual([Q1, Q2]);
    // Nothing but the row's words leaves: no key, no response, no stats object.
    expect(JSON.stringify(result)).not.toContain("answerKey");
    expect(JSON.stringify(result)).not.toContain("correctOptionId");
  });

  it("is a failure to say, never a thrown error, when a read fails", async () => {
    failMarks = true;
    const run = await rt.run(() => readQuizResults(client, BANK));
    expect(run.ok && run.value).toEqual({ ok: false });
  });
});

describe("the question page's results", () => {
  it("reads the quiz's questions and marks side by side, and uses the answers it was handed", async () => {
    const run = await rt.run(() =>
      readQuestionResults(client, {
        bankId: BANK,
        itemId: Q1,
        answers: rt.trip("question_answers", answers()),
      }),
    );
    expect(run.waves).toBe(1);
    expect(rt.log.map((trip) => trip.name).sort()).toEqual([
      "items",
      "question_answers",
      "quiz_question_marks",
    ]);
    const result = run.ok ? run.value : null;
    expect(result?.kind).toBe("read");
    if (result?.kind !== "read") return;
    expect(result.stats.answers).toBe(24);
    expect(result.stats.flags).toEqual({
      state: "checked",
      raised: ["too_hard", "wrong_answer_ahead"],
    });
    expect(result.distribution?.kind).toBe("options");
    expect(result.choicesCounted).toBe(24);
  });

  it("says the question cannot be scored when its saved row does not validate", async () => {
    const run = await rt.run(() =>
      readQuestionResults(client, {
        bankId: BANK,
        itemId: "00000000-0000-4000-8000-0000000000a3",
        answers: rt.trip("question_answers", []),
      }),
    );
    expect(run.ok && run.value).toEqual({ kind: "incomplete" });
  });

  it("is a failure to say when a read fails", async () => {
    const run = await rt.run(() =>
      readQuestionResults(client, {
        bankId: BANK,
        itemId: Q1,
        answers: rt.trip("question_answers", () => {
          throw new Error("boom");
        }),
      }),
    );
    expect(run.ok && run.value).toEqual({ kind: "failed" });
  });
});
