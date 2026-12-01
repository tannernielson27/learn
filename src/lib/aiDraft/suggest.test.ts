import { describe, expect, it, vi } from "vitest";
import { SUGGEST_ERRORS, type SuggestRationaleResult } from "@/lib/authoring/rationaleSuggestion";
import type { RouteAuthor } from "@/lib/authoring/session";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { stagedEhr } from "@/lib/ngn/fixtures/chart-reveal";
import { recordAtStep } from "@/lib/ngn/chartReveal";
import type { Item } from "@/lib/ngn/schemas";
import { toItemRow } from "@/lib/supabase/itemRows";
import type { RationaleInput } from "./rationale";
import { suggestRationaleFor, type SuggestDeps } from "./suggest";

const ITEM_ID = "11111111-1111-4111-8111-111111111111";

/** A select-all question as it is stored, keyed, with no rationale. */
function storedRow(overrides: Record<string, unknown> = {}) {
  const item = { ...structuredClone(FIXTURES.multiple_response.canonical), rationale: {} };
  return { id: ITEM_ID, status: "draft", ...toItemRow(item as Item), ...overrides };
}

/** Just enough of the Supabase client: each table answers one read. */
function client(tables: Record<string, { data: unknown; error?: unknown }>) {
  const from = vi.fn((table: string) => {
    const answer = tables[table] ?? { data: null, error: null };
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: answer.data, error: answer.error ?? null }),
    };
    return chain;
  });
  return { from };
}

function deps(
  overrides: Partial<SuggestDeps> = {},
  tables: Record<string, { data: unknown; error?: unknown }> = { items: { data: storedRow() } },
) {
  const supabase = client(tables);
  type DraftInput = RationaleInput & {
    orgId: string;
    userId: string;
    knownIds: ReadonlySet<string>;
  };
  const draft = vi.fn<(input: DraftInput) => Promise<SuggestRationaleResult>>(async () => ({
    status: "suggested",
    general: "Why.",
    perElement: {},
  }));
  const author: RouteAuthor = {
    status: "ok",
    supabase: supabase as never,
    userId: "user-1",
    email: "t@example.test",
    orgId: "org-1",
    readOnly: null,
  };
  const base: SuggestDeps = { enabled: true, author: async () => author, draft };
  return { deps: { ...base, ...overrides }, draft, supabase };
}

describe("suggestRationaleFor", () => {
  it("drafts for a keyed question of the teacher's own workspace", async () => {
    const { deps: d, draft } = deps();
    await expect(suggestRationaleFor(ITEM_ID, d)).resolves.toEqual({
      status: "suggested",
      general: "Why.",
      perElement: {},
    });
    const input = draft.mock.calls[0][0];
    expect(input.orgId).toBe("org-1");
    expect(input.record).toBeNull();
    expect(input.targets[0].key).toBe("general");
    expect(input.targets).toHaveLength(
      1 + FIXTURES.multiple_response.canonical.content.options.length,
    );
  });

  it("is off when the flag is off, before anything is read", async () => {
    const { deps: d, draft, supabase } = deps({ enabled: false });
    await expect(suggestRationaleFor(ITEM_ID, d)).resolves.toEqual({
      status: "refused",
      error: SUGGEST_ERRORS.off,
    });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(draft).not.toHaveBeenCalled();
  });

  it.each<[string, RouteAuthor]>([
    ["a student", { status: "forbidden", role: "student" }],
    ["someone signed out", { status: "signed_out" }],
    ["an account with no workspace", { status: "forbidden", role: null }],
  ])("tells %s the question does not exist", async (_who, author) => {
    const { deps: d, draft } = deps({ author: async () => author });
    await expect(suggestRationaleFor(ITEM_ID, d)).resolves.toEqual({
      status: "refused",
      error: SUGGEST_ERRORS.notFound,
    });
    expect(draft).not.toHaveBeenCalled();
  });

  it("tells another workspace's teacher the question does not exist (RLS returns no row)", async () => {
    const { deps: d, draft } = deps({}, { items: { data: null } });
    await expect(suggestRationaleFor(ITEM_ID, d)).resolves.toEqual({
      status: "refused",
      error: SUGGEST_ERRORS.notFound,
    });
    expect(draft).not.toHaveBeenCalled();
  });

  it("refuses an id that is not one, and an archived question", async () => {
    const { deps: d } = deps();
    await expect(suggestRationaleFor("../x", d)).resolves.toMatchObject({
      error: SUGGEST_ERRORS.notFound,
    });
    const archived = deps({}, { items: { data: storedRow({ status: "archived" }) } });
    await expect(suggestRationaleFor(ITEM_ID, archived.deps)).resolves.toMatchObject({
      error: SUGGEST_ERRORS.notFound,
    });
  });

  it("refuses a question with no key or an invalid one before any reservation or call", async () => {
    for (const answer_key of [{}, { correctOptionIds: [] }, { correctOptionIds: ["nope"] }]) {
      const { deps: d, draft } = deps({}, { items: { data: storedRow({ answer_key }) } });
      await expect(suggestRationaleFor(ITEM_ID, d)).resolves.toEqual({
        status: "refused",
        error: SUGGEST_ERRORS.noKey,
      });
      expect(draft).not.toHaveBeenCalled();
    }
  });

  it("refuses a read-only workspace as off", async () => {
    const { deps: d, draft } = deps();
    const author = (await d.author()) as Extract<RouteAuthor, { status: "ok" }>;
    const readOnly = deps({
      author: async () => ({ ...author, readOnly: { reason: "x" } as never }),
    });
    await expect(suggestRationaleFor(ITEM_ID, readOnly.deps)).resolves.toMatchObject({
      error: SUGGEST_ERRORS.off,
    });
    expect(draft).not.toHaveBeenCalled();
  });

  it("asks only for the empty boxes, and for nothing when all have text", async () => {
    const options = FIXTURES.multiple_response.canonical.content.options;
    const written = {
      general: { kind: "markdown", value: "Mine." },
      perElement: { [options[0].id]: { kind: "markdown", value: "Mine too." } },
    };
    const some = deps({}, { items: { data: storedRow({ rationale: written }) } });
    await suggestRationaleFor(ITEM_ID, some.deps);
    const keys = some.draft.mock.calls[0][0].targets.map((target) => target.key);
    expect(keys).not.toContain("general");
    expect(keys).not.toContain(options[0].id);
    expect(some.draft.mock.calls[0][0].knownIds.has(options[0].id)).toBe(true);
  });

  it("reads a case study step's record at its step, no further", async () => {
    const { deps: d, draft } = deps(
      {},
      {
        items: { data: storedRow({ cjmm_step: 2 }) },
        case_study_items: { data: { position: 2, case_study_id: "cs-1" } },
        case_studies: { data: { ehr: stagedEhr } },
      },
    );
    await suggestRationaleFor(ITEM_ID, d);
    const record = draft.mock.calls[0][0].record;
    expect(record).toEqual(recordAtStep(stagedEhr, 2));
    expect(JSON.stringify(record)).not.toContain("tp_0400");
    expect(JSON.stringify(recordAtStep(stagedEhr, 6))).toContain("tp_0400");
  });

  it("sends no record when a step's case study record cannot be read", async () => {
    const { deps: d, draft } = deps(
      {},
      {
        items: { data: storedRow() },
        case_study_items: { data: { position: 3, case_study_id: "cs-1" } },
        case_studies: { data: { ehr: { not: "a record" } } },
      },
    );
    await suggestRationaleFor(ITEM_ID, d);
    expect(draft.mock.calls[0][0].record).toBeNull();
  });

  it("says it failed when the question cannot be read", async () => {
    const { deps: d } = deps({}, { items: { data: null, error: { code: "57014" } } });
    await expect(suggestRationaleFor(ITEM_ID, d)).resolves.toEqual({
      status: "refused",
      error: SUGGEST_ERRORS.failed,
    });
  });
});
