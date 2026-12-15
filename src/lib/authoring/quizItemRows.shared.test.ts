import { describe, expect, it, vi } from "vitest";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { itemSchema } from "@/lib/ngn/schemas";
import { toItemRow } from "@/lib/supabase/itemRows";
import { listItems, listTaggedRows, WARNING_SCAN_LIMIT } from "./banks";
import { NO_BANK_FILTER } from "./bankSearch";
import { readQuizResults } from "./questionResultsData";

// React's `cache` memoizes only inside a server render; outside one it calls through. This stands in
// for one request's scope: a memo per argument, which is what the quiz page's render gets.
vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  cache: <A extends object, R>(fn: (arg: A) => R) => {
    const memo = new WeakMap<A, R>();
    return (arg: A) => {
      if (!memo.has(arg)) memo.set(arg, fn(arg));
      return memo.get(arg)!;
    };
  },
}));

const BANK = "6fa459ea-ee8a-4ca4-894e-db77e160355e";
const warned = itemSchema.parse({ ...FIXTURES.multiple_choice.canonical, rationale: {} });
const clean = itemSchema.parse(FIXTURES.multiple_choice.canonical);

const listed = (id: string) => ({
  id,
  type: "multiple_choice",
  status: "published",
  updated_at: "2026-09-19T12:00:00Z",
  cjmm_step: 1,
  tags: [],
  stem: { kind: "markdown", value: "Stem" },
  max_points: 1,
  stem_match: null,
  text_match: null,
  rationale_match: false,
  total_count: 300,
});

const row = (id: string) => ({ ...toItemRow(id.startsWith("w") ? warned : clean), id });

/**
 * A client for the quiz page's question reads: the list function answers the page and the scan
 * with their own ids, the marks read answers none, the whole-quiz read answers `quizIds` (or
 * fails, or never answers), and the read by id answers a row for each id asked. Records every whole-row read.
 */
function fakeClient(pageIds: string[], scanIds: string[], quizIds: string[] | "fails" | "never") {
  const wholeReads: Array<{ kind: "quiz" } | { kind: "ids"; ids: string[] }> = [];
  const rpc = vi.fn(async (name: string, args: { page_size: number }) => {
    if (name === "quiz_question_marks") return { data: [], error: null };
    return {
      data: (args.page_size === WARNING_SCAN_LIMIT ? scanIds : pageIds).map(listed),
      error: null,
    };
  });
  const from = vi.fn(() => {
    let whole = false;
    let ids: string[] | null = null;
    const chain: Record<string, unknown> = {};
    for (const method of ["eq", "neq", "is", "textSearch", "limit"]) chain[method] = () => chain;
    chain.select = (columns: string) => {
      whole = columns.includes("answer_key");
      return chain;
    };
    chain.in = (_column: string, values: string[]) => {
      ids = values;
      return chain;
    };
    chain.then = (resolve: (value: unknown) => unknown) => {
      if (!whole) return resolve({ data: scanIds.map((id) => ({ id, cjmm_step: 1, tags: [] })) });
      if (ids === null) {
        wholeReads.push({ kind: "quiz" });
        if (quizIds === "never") return new Promise(() => undefined);
        if (quizIds === "fails") return resolve({ data: null, error: { message: "down" } });
        return resolve({ data: quizIds.map(row), error: null });
      }
      wholeReads.push({ kind: "ids", ids });
      return resolve({ data: ids.map(row), error: null });
    };
    return chain;
  });
  return { client: { from, rpc } as never, wholeReads };
}

const ids = (prefix: string, count: number, start = 0) =>
  Array.from({ length: count }, (_, index) => `${prefix}${start + index}`);

/**
 * The quiz page's three readers of whole question rows, started in the page's order. The page
 * awaits the list and the tag counts before it paints; the results stream in behind Suspense.
 */
async function quizPage(client: never) {
  const results = readQuizResults(client, BANK);
  const [itemPage, tagged] = await Promise.all([
    listItems(client, BANK, { kind: "all" }, NO_BANK_FILTER, 1),
    listTaggedRows(client, BANK),
  ]);
  return { results, itemPage, tagged };
}

/** The same readers when the whole-quiz read has already returned before the list asks. */
async function quizPageAfterResults(client: never) {
  const results = await readQuizResults(client, BANK);
  const [itemPage, tagged] = await Promise.all([
    listItems(client, BANK, { kind: "all" }, NO_BANK_FILTER, 1),
    listTaggedRows(client, BANK),
  ]);
  return { results, itemPage, tagged };
}

describe("the quiz page reads its question rows once per request (compute 2026-12)", () => {
  const scan = [...ids("w", 100), ...ids("c", 100)];
  const page = scan.slice(0, 50);
  const byId = [{ kind: "quiz" }, { kind: "ids", ids: page }, { kind: "ids", ids: scan.slice(50) }];

  it("never waits on a whole-quiz read still in flight: the counts come from the read by id", async () => {
    const fake = fakeClient(page, scan, "never");
    const { itemPage, tagged } = await quizPage(fake.client);
    // Same reads as main: the list and the tag counts read their rows by id, unblocked.
    expect(fake.wholeReads).toEqual(byId);
    expect(itemPage.items.map((item) => [item.id, item.warningCount])).toEqual(
      page.map((id) => [id, 1]),
    );
    expect(tagged.filter((entry) => entry.hasWarnings)).toHaveLength(100);
  });

  it("counts warnings from a whole-quiz read that has already returned: 1 read, not 3", async () => {
    const fake = fakeClient(page, scan, scan);
    const { results, itemPage, tagged } = await quizPageAfterResults(fake.client);
    expect(fake.wholeReads).toEqual([{ kind: "quiz" }]);
    expect(results.ok).toBe(true);
    expect(itemPage.items.map((item) => [item.id, item.warningCount])).toEqual(
      page.map((id) => [id, 1]),
    );
    expect(tagged.filter((entry) => entry.hasWarnings)).toHaveLength(100);
  });

  it("reads by id only the rows a returned whole-quiz read did not include (past its limit)", async () => {
    const fake = fakeClient(page, scan, scan.slice(0, 150));
    const { itemPage, tagged } = await quizPageAfterResults(fake.client);
    expect(fake.wholeReads).toEqual([{ kind: "quiz" }, { kind: "ids", ids: scan.slice(150) }]);
    expect(itemPage.items.map((item) => item.warningCount)).toEqual(page.map(() => 1));
    expect(tagged.filter((entry) => entry.hasWarnings)).toHaveLength(100);
  });

  it("falls back to the read by id when the whole-quiz read fails, with the same counts", async () => {
    const fake = fakeClient(page, scan, "fails");
    const { results, itemPage, tagged } = await quizPageAfterResults(fake.client);
    expect(results.ok).toBe(false);
    expect(fake.wholeReads).toEqual(byId);
    expect(itemPage.items.map((item) => item.warningCount)).toEqual(page.map(() => 1));
    expect(tagged.filter((entry) => entry.hasWarnings)).toHaveLength(100);
  });

  it("never reads the whole quiz for a list alone", async () => {
    const fake = fakeClient(page, scan, scan);
    await listItems(fake.client, BANK, { kind: "all" }, NO_BANK_FILTER, 1);
    expect(fake.wholeReads).toEqual([{ kind: "ids", ids: page }]);
  });
});
