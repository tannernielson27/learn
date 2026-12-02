import { describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_ERRORS } from "@/lib/authoring/rateLimit";
import type { RouteAuthor } from "@/lib/authoring/session";
import { VARIANT_ERRORS, variantDraftedPaths } from "@/lib/authoring/variant";
import { FIXTURES } from "@/lib/ngn/fixtures";
import type { Item } from "@/lib/ngn/schemas";
import { toItemRow } from "@/lib/supabase/itemRows";
import type { VariantDraftResult } from "./variant";
import { writeVariantFor, type WriteVariantDeps } from "./writeVariant";

const SOURCE_ID = "11111111-1111-4111-8111-111111111111";
const NEW_ID = "33333333-3333-4333-8333-333333333333";
const BANK = "44444444-4444-4444-8444-444444444444";
const FOLDER = "55555555-5555-4555-8555-555555555555";
const ORG = "66666666-6666-4666-8666-666666666666";

/** A published multiple choice question as it is stored, with a step, tags and a folder. */
function storedRow(overrides: Record<string, unknown> = {}) {
  const item = {
    ...structuredClone(FIXTURES.multiple_choice.canonical),
    id: SOURCE_ID,
    cjmmStep: 3,
    tags: ["cardiac"],
  } as Item;
  return {
    id: SOURCE_ID,
    bank_id: BANK,
    org_id: ORG,
    folder_id: FOLDER,
    status: "published",
    answer_key_confirmed: true,
    ...toItemRow(item),
    ...overrides,
  };
}

/** The variant the drafting call hands back: the fixture under the new id, at version 1. */
const drafted = (): Item =>
  ({
    ...structuredClone(FIXTURES.multiple_choice.canonical),
    id: NEW_ID,
    version: 1,
    cjmmStep: 3,
    tags: ["cardiac"],
  }) as Item;

type Tables = Record<string, { data: unknown; error?: unknown }>;

/** Just enough of the Supabase client: each table answers one read, and items takes an insert. */
function client(tables: Tables, inserted: { data: unknown; error: unknown }) {
  const insert = vi.fn<(row: Record<string, unknown>) => { select: () => Promise<unknown> }>(
    () => ({ select: async () => inserted }),
  );
  const from = vi.fn((table: string) => {
    const answer = tables[table] ?? { data: null, error: null };
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: answer.data, error: answer.error ?? null }),
      insert,
    };
    return chain;
  });
  return { from, insert };
}

function deps(
  overrides: Partial<WriteVariantDeps> = {},
  tables: Tables = { items: { data: storedRow() } },
  inserted: { data: unknown; error: unknown } = { data: [{ id: NEW_ID }], error: null },
  author: Partial<Extract<RouteAuthor, { status: "ok" }>> = {},
) {
  const supabase = client(tables, inserted);
  const draft = vi.fn<WriteVariantDeps["draft"]>(async (): Promise<VariantDraftResult> => ({
    status: "drafted",
    item: drafted(),
  }));
  const routeAuthor: RouteAuthor = {
    status: "ok",
    supabase: supabase as never,
    userId: "user-1",
    email: "t@example.test",
    orgId: ORG,
    readOnly: null,
    ...author,
  };
  const base: WriteVariantDeps = {
    enabled: true,
    author: async () => routeAuthor,
    draft,
    newId: () => NEW_ID,
  };
  return { deps: { ...base, ...overrides }, draft, supabase };
}

describe("writeVariantFor", () => {
  it("drafts from the question read again, and saves an unconfirmed draft linked to it", async () => {
    const { deps: d, draft, supabase } = deps();
    await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({ status: "created", id: NEW_ID });

    const input = draft.mock.calls[0][0];
    expect(input).toMatchObject({ orgId: ORG, userId: "user-1", id: NEW_ID });
    expect(input.source.id).toBe(SOURCE_ID);
    expect(input.source.type).toBe("multiple_choice");

    const row = supabase.insert.mock.calls[0][0];
    const item = drafted();
    expect(row).toEqual({
      id: NEW_ID,
      bank_id: BANK,
      org_id: ORG,
      folder_id: FOLDER,
      created_by: "user-1",
      status: "draft",
      ...toItemRow(item),
      ai_drafted: variantDraftedPaths(item),
      answer_key_confirmed: false,
      variant_of: SOURCE_ID,
    });
    // The same step, tags and scoring rule as the original.
    expect(row.cjmm_step).toBe(3);
    expect(row.tags).toEqual(["cardiac"]);
    expect((row.scoring as { model: string }).model).toBe("zero_one");
  });

  it("is off when the flag is off, before anything is read", async () => {
    const { deps: d, draft, supabase } = deps({ enabled: false });
    await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.off,
    });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(draft).not.toHaveBeenCalled();
  });

  it.each([
    ["signed out", { status: "signed_out" } as RouteAuthor],
    ["a student", { status: "forbidden", role: "student" } as RouteAuthor],
  ])("answers %s that the question does not exist, and calls nothing", async (_who, author) => {
    const { deps: d, draft } = deps({ author: async () => author });
    await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.notFound,
    });
    expect(draft).not.toHaveBeenCalled();
  });

  it("refuses a read-only workspace before any read", async () => {
    const {
      deps: d,
      draft,
      supabase,
    } = deps({}, undefined, undefined, {
      readOnly: { reason: "lapsed" } as never,
    });
    await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.off,
    });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(draft).not.toHaveBeenCalled();
  });

  it("answers another workspace's teacher, whose read finds no row, that it does not exist", async () => {
    const { deps: d, draft } = deps({}, { items: { data: null } });
    await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.notFound,
    });
    expect(draft).not.toHaveBeenCalled();
  });

  it("refuses a malformed id and an archived question", async () => {
    const malformed = deps();
    await expect(writeVariantFor("nope", malformed.deps)).resolves.toMatchObject({
      error: VARIANT_ERRORS.notFound,
    });
    const archived = deps({}, { items: { data: storedRow({ status: "archived" }) } });
    await expect(writeVariantFor(SOURCE_ID, archived.deps)).resolves.toMatchObject({
      error: VARIANT_ERRORS.notFound,
    });
    expect(archived.draft).not.toHaveBeenCalled();
  });

  it.each(["highlight_text", "dragdrop_cloze", "ordered_response", "bowtie"] as const)(
    "refuses a %s question before any model call",
    async (type) => {
      const fixture = { ...FIXTURES[type].canonical, id: SOURCE_ID } as Item;
      const {
        deps: d,
        draft,
        supabase,
      } = deps({}, { items: { data: storedRow({ ...toItemRow(fixture) }) } });
      await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({
        status: "refused",
        error: VARIANT_ERRORS.unavailable,
      });
      expect(draft).not.toHaveBeenCalled();
      expect(supabase.insert).not.toHaveBeenCalled();
    },
  );

  it("refuses a case study step before any model call", async () => {
    const { deps: d, draft } = deps(
      {},
      {
        items: { data: storedRow() },
        case_study_items: { data: { case_study_id: "77777777-7777-4777-8777-777777777777" } },
      },
    );
    await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.caseStudyStep,
    });
    expect(draft).not.toHaveBeenCalled();
  });

  it("refuses a question whose own key is not confirmed yet", async () => {
    const { deps: d, draft } = deps(
      {},
      { items: { data: storedRow({ answer_key_confirmed: false }) } },
    );
    await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.unconfirmed,
    });
    expect(draft).not.toHaveBeenCalled();
  });

  it("refuses a question without a complete key before any model call", async () => {
    const { deps: d, draft } = deps({}, { items: { data: storedRow({ answer_key: {} }) } });
    await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.noKey,
    });
    expect(draft).not.toHaveBeenCalled();
  });

  it("says a read that failed failed", async () => {
    const items = deps({}, { items: { data: null, error: { code: "x" } } });
    await expect(writeVariantFor(SOURCE_ID, items.deps)).resolves.toMatchObject({
      error: VARIANT_ERRORS.failed,
    });
    const place = deps(
      {},
      { items: { data: storedRow() }, case_study_items: { data: null, error: { code: "x" } } },
    );
    await expect(writeVariantFor(SOURCE_ID, place.deps)).resolves.toMatchObject({
      error: VARIANT_ERRORS.failed,
    });
    expect(place.draft).not.toHaveBeenCalled();
  });

  it("creates nothing when the drafting call refuses, and passes its sentence on", async () => {
    const { deps: d, supabase } = deps({
      draft: async () => ({ status: "refused", error: VARIANT_ERRORS.capReached }),
    });
    await expect(writeVariantFor(SOURCE_ID, d)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.capReached,
    });
    expect(supabase.insert).not.toHaveBeenCalled();
  });

  it("says why a save that was refused created nothing", async () => {
    const limited = deps({}, undefined, { data: null, error: { code: "54000" } });
    await expect(writeVariantFor(SOURCE_ID, limited.deps)).resolves.toEqual({
      status: "refused",
      error: RATE_LIMIT_ERRORS.limited,
    });
    const failed = deps({}, undefined, { data: null, error: { code: "42501" } });
    await expect(writeVariantFor(SOURCE_ID, failed.deps)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.notSaved,
    });
    const nothing = deps({}, undefined, { data: [], error: null });
    await expect(writeVariantFor(SOURCE_ID, nothing.deps)).resolves.toEqual({
      status: "refused",
      error: VARIANT_ERRORS.notSaved,
    });
  });
});
