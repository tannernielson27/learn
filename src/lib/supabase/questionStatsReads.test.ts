import { describe, expect, it, vi } from "vitest";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { buildQuestionStats } from "@/lib/ngn/questionStats";
import { itemSchema, type Item } from "@/lib/ngn/schemas";
import { revealOf } from "@/lib/ngn/submit";
import {
  MARKS_PAGE_SIZE,
  QUESTION_ANSWERS_LIMIT,
  questionStatsInput,
  readQuestionAnswers,
  readQuizQuestionMarks,
  toQuestionAnswer,
  toQuestionMark,
  type QuestionAnswerRow,
  type QuizQuestionMarkRow,
} from "./questionStatsReads";

type Reply = { data?: unknown; error?: { code?: string; message?: string } | null };
type Client = Parameters<typeof readQuizQuestionMarks>[0];

const BANK = "00000000-0000-4000-8000-0000000000b1";
const SESSION = "00000000-0000-4000-8000-0000000000e1";
const ASSIGNMENT = "00000000-0000-4000-8000-0000000000f1";

const mc: Item = itemSchema.parse(FIXTURES.multiple_choice.canonical);
const mr: Item = itemSchema.parse(FIXTURES.multiple_response.canonical);

/** The answerKey and scoring the function hands back on a marks row: the reveal without rationale. */
const keyOf = (item: Item) => {
  const { answerKey, scoring } = revealOf(item);
  return { answerKey, scoring };
};

const markRow = (over: Partial<QuizQuestionMarkRow> = {}): QuizQuestionMarkRow => ({
  use_kind: "live",
  use_id: SESSION,
  used_at: "2026-11-20T15:00:00+00:00",
  answerer: "a1",
  item_id: mc.id,
  // numeric over PostgREST is a number, but a driver may hand back a string.
  points: "1.00" as unknown as number,
  max_points: 1,
  scored_key: keyOf(mc),
  ...over,
});

const answerRow = (over: Partial<QuestionAnswerRow> = {}): QuestionAnswerRow => ({
  use_kind: "assignment",
  use_id: ASSIGNMENT,
  used_at: "2026-11-21T15:00:00+00:00",
  answerer: "b1",
  item_id: mc.id,
  points: 0,
  max_points: 1,
  response: { selectedOptionId: "a" },
  reveal: revealOf(mc),
  ...over,
});

/** `rpc(name, args).range(from, to)`, answering from a list of pages and recording each call. */
function fakeRpc(name: string, args: Record<string, string>, pages: Reply[]) {
  const ranges: [number, number][] = [];
  const rpc = vi.fn((called: string, given: unknown) => {
    expect(called).toBe(name);
    expect(given).toEqual(args);
    return {
      range: async (from: number, to: number) => {
        ranges.push([from, to]);
        return pages.shift() ?? { data: [], error: null };
      },
    };
  });
  return { client: { rpc } as unknown as Client, rpc, ranges };
}

describe("toQuestionMark", () => {
  it("maps a marks row to #615's QuestionMark, numbers as numbers and the key as reveal", () => {
    expect(toQuestionMark(markRow())).toEqual({
      useKind: "live",
      useId: SESSION,
      answerer: "a1",
      itemId: mc.id,
      points: 1,
      maxPoints: 1,
      reveal: keyOf(mc),
    });
  });

  it("keeps an assignment row and a row with no stored key", () => {
    expect(toQuestionMark(markRow({ use_kind: "assignment", scored_key: null }))).toMatchObject({
      useKind: "assignment",
      reveal: null,
    });
  });

  it("drops a row whose use it does not understand", () => {
    expect(toQuestionMark(markRow({ use_kind: "practice" }))).toBeNull();
  });

  it("passes a row with missing numbers through as not finite, for #615 to count as unusable", () => {
    const noPoints = toQuestionMark(markRow({ points: null as unknown as number }));
    const noMax = toQuestionMark(markRow({ max_points: null as unknown as number }));
    expect(noPoints).toMatchObject({ points: Number.NaN, maxPoints: 1 });
    expect(noMax).toMatchObject({ points: 1, maxPoints: Number.NaN });
    const stats = buildQuestionStats(
      questionStatsInput({
        items: [mc],
        marks: [
          markRow({ answerer: "a1" }),
          markRow({ answerer: "a2", points: null as unknown as number }),
        ],
      }),
    );
    expect(stats[0]).toMatchObject({ answers: 1, unusableAnswers: 1 });
  });
});

describe("toQuestionAnswer", () => {
  it("maps an answers row to #615's QuestionAnswer, with its response and stored reveal", () => {
    expect(toQuestionAnswer(answerRow())).toEqual({
      useKind: "assignment",
      useId: ASSIGNMENT,
      answerer: "b1",
      itemId: mc.id,
      points: 0,
      maxPoints: 1,
      reveal: revealOf(mc),
      response: { selectedOptionId: "a" },
    });
  });

  it("drops a row it does not understand", () => {
    expect(toQuestionAnswer(answerRow({ use_kind: "" }))).toBeNull();
  });
});

describe("questionStatsInput", () => {
  it("builds exactly #615's input: the items, the marks, and answers per question read", () => {
    const input = questionStatsInput({
      items: [mc, mr],
      marks: [markRow(), markRow({ use_kind: "practice" })],
      answers: { [mc.id]: [answerRow()] },
    });
    expect(input.items).toEqual([mc, mr]);
    expect(input.marks).toHaveLength(1);
    expect(input.answers).toEqual({ [mc.id]: [toQuestionAnswer(answerRow())] });
  });

  it("leaves answers out when none were read, so every question is not_read", () => {
    const input = questionStatsInput({ items: [mc], marks: [] });
    expect(input.answers).toBeUndefined();
    expect(buildQuestionStats(input)[0].choices).toEqual({ state: "not_read" });
  });

  it("a question read with no answers is counted at zero, not left unread", () => {
    const stats = buildQuestionStats(
      questionStatsInput({ items: [mc], marks: [], answers: { [mc.id]: [] } }),
    );
    expect(stats[0].choices).toMatchObject({ state: "counted", answers: 0 });
  });

  it("hands each row's stored key to #615, which sets aside an answer scored with an earlier key", () => {
    const earlier = {
      ...keyOf(mc),
      scoring: { ...mc.scoring, maxPoints: mc.scoring.maxPoints + 1 },
    };
    const stats = buildQuestionStats(
      questionStatsInput({
        items: [mc],
        marks: [
          markRow({ answerer: "a1" }),
          markRow({ answerer: "a2", scored_key: null }),
          markRow({ answerer: "a3", scored_key: earlier }),
        ],
      }),
    );
    // a1 has the current key; a2 predates stored keys and counts as current; a3 does not count.
    expect(stats[0]).toMatchObject({ answers: 2, earlierAnswers: 1 });
  });

  it("a rationale is not part of the key: a full reveal row and a key-only row agree", () => {
    const stats = buildQuestionStats(
      questionStatsInput({
        items: [mc],
        marks: [markRow()],
        answers: {
          [mc.id]: [answerRow({ reveal: { ...revealOf(mc), rationale: { general: "reworded" } } })],
        },
      }),
    );
    expect(stats[0]).toMatchObject({ answers: 1, earlierAnswers: 0 });
    expect(stats[0].choices).toMatchObject({ state: "counted", answers: 1, earlierAnswers: 0 });
  });
});

/** `rpc(name, args)` awaited directly, answering from a list of pages and recording each call. */
function fakeCursorRpc(name: string, pages: Reply[]) {
  const calls: unknown[] = [];
  const rpc = vi.fn(async (called: string, given: unknown) => {
    expect(called).toBe(name);
    calls.push(given);
    return pages.shift() ?? { data: [], error: null };
  });
  return { client: { rpc } as unknown as Client, rpc, calls };
}

describe("readQuizQuestionMarks", () => {
  const FIRST = { target_bank: BANK, page_size: MARKS_PAGE_SIZE };

  it("reads a page at a time, each after the last row of the one before, until a short page", async () => {
    expect(MARKS_PAGE_SIZE).toBe(1000);
    const first = Array.from({ length: 1000 }, (_, i) => markRow({ answerer: `a${i}` }));
    const second = Array.from({ length: 1000 }, (_, i) =>
      markRow({ use_kind: "live", use_id: ASSIGNMENT, answerer: `b${i}`, item_id: mr.id }),
    );
    const fake = fakeCursorRpc("quiz_question_marks", [
      { data: first, error: null },
      { data: second, error: null },
      { data: [markRow({ answerer: "last" }), markRow({ use_kind: "practice" })], error: null },
    ]);
    const rows = await readQuizQuestionMarks(fake.client, BANK);
    expect(fake.calls).toEqual([
      FIRST,
      {
        ...FIRST,
        after_use_kind: "live",
        after_use_id: SESSION,
        after_answerer: "a999",
        after_item_id: mc.id,
      },
      {
        ...FIRST,
        after_use_kind: "live",
        after_use_id: ASSIGNMENT,
        after_answerer: "b999",
        after_item_id: mr.id,
      },
    ]);
    expect(rows).toHaveLength(2002);
    expect(rows[0]).toBe(first[0]);
    expect(rows[2001]).toMatchObject({ use_kind: "practice" });
    // The adapter, not the reader, drops what it does not understand.
    expect(questionStatsInput({ items: [mc], marks: rows }).marks).toHaveLength(2001);
  });

  it("one short page is the whole read: no second call", async () => {
    const fake = fakeCursorRpc("quiz_question_marks", [{ data: [markRow()], error: null }]);
    await expect(readQuizQuestionMarks(fake.client, BANK)).resolves.toHaveLength(1);
    expect(fake.calls).toEqual([FIRST]);
  });

  it("a full last page is followed by one empty page, which ends the read", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => markRow({ answerer: `a${i}` }));
    const fake = fakeCursorRpc("quiz_question_marks", [
      { data: full, error: null },
      { data: [], error: null },
    ]);
    await expect(readQuizQuestionMarks(fake.client, BANK)).resolves.toHaveLength(1000);
    expect(fake.calls).toHaveLength(2);
  });

  it("throws when a page fails, so a half-read quiz is never shown as a real one", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => markRow({ answerer: `a${i}` }));
    const fake = fakeCursorRpc("quiz_question_marks", [
      { data: full, error: null },
      { data: null, error: { message: "boom" } },
    ]);
    await expect(readQuizQuestionMarks(fake.client, BANK)).rejects.toThrow(/quiz question marks/);
  });

  it("throws rather than loop when a full page does not move the cursor on", async () => {
    const stuck = Array.from({ length: 1000 }, () => markRow());
    const fake = fakeCursorRpc("quiz_question_marks", [
      { data: stuck, error: null },
      { data: stuck, error: null },
    ]);
    await expect(readQuizQuestionMarks(fake.client, BANK)).rejects.toThrow(/did not move on/);
    expect(fake.calls).toHaveLength(2);
  });

  it("an empty read is no marks: another workspace's quiz reads like one nobody answered", async () => {
    const fake = fakeCursorRpc("quiz_question_marks", [{ data: [], error: null }]);
    await expect(readQuizQuestionMarks(fake.client, BANK)).resolves.toEqual([]);
    expect(fake.calls).toEqual([FIRST]);
  });
});

describe("readQuestionAnswers", () => {
  it("reads one question's answers, and never past the function's cap", async () => {
    const page = Array.from({ length: 1000 }, (_, i) => answerRow({ answerer: `b${i}` }));
    const fake = fakeRpc("question_answers", { target_item: mc.id }, [
      { data: page, error: null },
      { data: page, error: null },
      { data: [answerRow({ answerer: "over" })], error: null },
    ]);
    const answers = await readQuestionAnswers(fake.client, mc.id);
    expect(QUESTION_ANSWERS_LIMIT).toBe(2000);
    expect(answers).toHaveLength(QUESTION_ANSWERS_LIMIT);
    expect(fake.ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("throws when the read fails", async () => {
    const fake = fakeRpc("question_answers", { target_item: mc.id }, [
      { data: null, error: { message: "nope" } },
    ]);
    await expect(readQuestionAnswers(fake.client, mc.id)).rejects.toThrow(/question answers/);
  });
});
