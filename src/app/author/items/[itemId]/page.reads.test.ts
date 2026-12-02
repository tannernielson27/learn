import { beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { itemSchema } from "@/lib/ngn/schemas";
import { toItemRow } from "@/lib/supabase/itemRows";
import { roundTrips } from "@/lib/testing/roundTrips";

/**
 * How many round trips in a row the question editor waits on. Every read is faked as a trip (see
 * `roundTrips`). The item and its published versions are both read as the author under RLS and
 * need nothing from each other, so they go out together; the item is still the 404 check.
 */

const ITEM = "00000000-0000-4000-8000-0000000000e1";
const BANK = "00000000-0000-4000-8000-0000000000b1";

let rt = roundTrips();
let row: Record<string, unknown> | null;
const asked: string[] = [];
let answersAsked: string[] = [];
let resultsAsked: { bankId: string; itemId: string; answers: Promise<unknown> }[] = [];
let answersPromise: Promise<unknown> | null = null;

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const supabase = {
  from: (table: string) => {
    asked.push(table);
    const builder: Record<string, unknown> = {};
    for (const step of ["select", "eq", "neq", "order"]) builder[step] = () => builder;
    builder.maybeSingle = () => rt.trip(table, () => ({ data: row, error: null }));
    builder.limit = () => rt.trip(table, { data: [], error: null });
    return builder;
  },
};
vi.mock("@/lib/authoring/session", () => ({
  requireAuthor: () => rt.trip("auth", { supabase, orgId: "org", userId: "u", email: "" }),
}));
vi.mock("@/app/author/archiveActions", () => ({
  archiveItemAction: vi.fn(),
  restoreItemAction: vi.fn(),
}));
vi.mock("@/app/author/duplicateActions", () => ({ duplicateItemAction: vi.fn() }));
vi.mock("./writeVariant", () => ({ writeVariant: vi.fn() }));
vi.mock("./confirmKey", () => ({ confirmAnswerKey: vi.fn() }));
vi.mock("@/lib/supabase/questionStatsReads", () => ({
  readQuestionAnswers: (_client: unknown, itemId: string) => {
    answersAsked.push(itemId);
    answersPromise = rt.trip("question_answers", []);
    return answersPromise;
  },
}));
vi.mock("@/lib/authoring/questionResultsData", () => ({
  readQuestionResults: (
    _client: unknown,
    input: { bankId: string; itemId: string; answers: Promise<unknown> },
  ) => {
    resultsAsked.push(input);
    return rt.trip("results", { kind: "failed" });
  },
}));

const { default: EditItemPage } = await import("./page");

const render = () =>
  rt.run(() => EditItemPage({ params: Promise.resolve({ itemId: ITEM }) } as never));

beforeEach(() => {
  rt = roundTrips();
  asked.length = 0;
  answersAsked = [];
  resultsAsked = [];
  answersPromise = null;
  const item = itemSchema.parse({ ...FIXTURES.multiple_choice.canonical, id: ITEM });
  row = { ...toItemRow(item), id: ITEM, bank_id: BANK, status: "draft", version: 1 };
});

describe("the question editor's round trips", () => {
  it("reads the item and its versions together: the editor waits on 2 trips in a row", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    expect(rt.waveOf("items")).toBe(2);
    expect(rt.waveOf("item_versions")).toBe(2);
    // #623: the variants written from it are read beside them, from the same table.
    expect(asked).toEqual(["items", "item_versions", "items"]);
    // #617: the Results panel streams in after; the page itself waits on nothing more.
    expect(rt.waveOf("results")).toBe(3);
  });

  it("calls question_answers once, beside the item, and hands it to the results (#617)", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    expect(answersAsked).toEqual([ITEM]);
    expect(rt.waveOf("question_answers")).toBe(2);
    expect(resultsAsked).toHaveLength(1);
    expect(resultsAsked[0]).toMatchObject({ bankId: BANK, itemId: ITEM });
    expect(resultsAsked[0]?.answers).toBe(answersPromise);
  });

  it("reads a variant's source after the row, which names it: one more trip, for a variant only (#623)", async () => {
    row = {
      ...row,
      variant_of: "00000000-0000-4000-8000-0000000000e2",
      answer_key_confirmed: false,
    };
    const result = await render();
    expect(result.ok).toBe(true);
    expect(asked).toEqual(["items", "item_versions", "items", "items"]);
    expect(rt.waveOf("results")).toBe(3);
  });

  it("is still a 404 for a question this author cannot see", async () => {
    row = null;
    const result = await render();
    expect(!result.ok && (result.error as Error).message).toBe("notFound");
    // Nothing of the quiz's results is read for a question that is not there.
    expect(resultsAsked).toHaveLength(0);
  });
});
