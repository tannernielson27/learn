import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * One server render per click (compute pass 2026-12). A Server Function that calls
 * `revalidatePath` gets the current route drawn again in its own response
 * (`node_modules/next/dist/docs/01-app/02-guides/server-actions.md`, "A single response carries
 * data and UI"), so a `router.refresh()` after it is a second render of the same page.
 *
 * These pin the server half: each action the client no longer follows with a refresh revalidates
 * the route on screen, for every result the client used to refresh after. The client half (no
 * refresh) is pinned in the components' own tests. Renders per click: 2 before, 1 after.
 */

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

const session = {
  supabase: {},
  userId: "00000000-0000-4000-8000-0000000000aa",
  orgId: "00000000-0000-4000-8000-0000000000f1",
};
vi.mock("@/lib/authoring/writer", () => ({ requireWriter: async () => session }));
vi.mock("@/lib/supabase/service", () => ({ createSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/rateLimit/postgresStore", () => ({ sharedRateLimitStore: () => ({}) }));
vi.mock("@/lib/authoring/rateLimit", () => ({ checkRateLimit: async () => ({ ok: true }) }));

const lib = vi.hoisted(() => ({
  dropEntry: vi.fn(),
  restoreEntry: vi.fn(),
  dropEntries: vi.fn(),
  splitCaseStudy: vi.fn(),
  importBatch: vi.fn(),
  discardBatch: vi.fn(),
  startStep: vi.fn(),
  publishCaseStudy: vi.fn(),
}));
vi.mock("@/lib/aiImport/review/actions", () => ({
  dropEntry: lib.dropEntry,
  restoreEntry: lib.restoreEntry,
  dropEntries: lib.dropEntries,
}));
vi.mock("@/lib/aiImport/review/split", () => ({ splitCaseStudy: lib.splitCaseStudy }));
vi.mock("@/lib/aiImport/commit/actions", () => ({
  importBatch: lib.importBatch,
  discardBatch: lib.discardBatch,
}));
vi.mock("@/lib/authoring/caseStudies", () => ({
  CASE_STUDY_ERRORS: { gone: "gone" },
  saveRecordForm: vi.fn(),
  startStep: lib.startStep,
  publishCaseStudy: lib.publishCaseStudy,
}));

const aiImport = await import("./aiImportActions");
const caseStudy = await import("./case-studies/[caseStudyId]/actions");

const REVIEW = ["/author/banks/[bankId]/ai-import/[batchId]", "page"];
const CASE_ID = "00000000-0000-4000-8000-000000000001";
const ENTRY = { batchId: CASE_ID, entryId: CASE_ID, version: 1 };
const REFUSED = { ok: false, code: "stale", message: "Changed in another tab." };

beforeEach(() => {
  revalidatePath.mockReset();
  for (const fn of Object.values(lib)) fn.mockReset();
});

describe("AI import review actions draw the review page again in their own response", () => {
  it.each([
    ["drop", () => aiImport.dropAiImportEntry(ENTRY), lib.dropEntry],
    ["restore", () => aiImport.restoreAiImportEntry(ENTRY), lib.restoreEntry],
  ] as const)("%s: revalidates on a change, and not on a refusal", async (_n, run, fn) => {
    fn.mockResolvedValueOnce({ ok: true, version: 2, status: "dropped" });
    await run();
    expect(revalidatePath.mock.calls).toEqual([REVIEW]);

    revalidatePath.mockReset();
    fn.mockResolvedValueOnce(REFUSED);
    // The client did not refresh after a refusal, so nothing is drawn again for it.
    expect(await run()).toEqual(REFUSED);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("drop all: revalidates after a change and after a refusal, which may follow some drops", async () => {
    lib.dropEntries.mockResolvedValueOnce({ ok: true, dropped: [], changed: [], left: 0 });
    await aiImport.dropAiImportEntries({ batchId: CASE_ID, entries: [] });
    expect(revalidatePath.mock.calls).toEqual([REVIEW]);

    revalidatePath.mockReset();
    lib.dropEntries.mockResolvedValueOnce({ ...REFUSED, dropped: [{ id: CASE_ID, version: 2 }] });
    await aiImport.dropAiImportEntries({ batchId: CASE_ID, entries: [] });
    expect(revalidatePath.mock.calls).toEqual([REVIEW]);
  });

  it("split: revalidates when split, also in part, and not on a refusal", async () => {
    lib.splitCaseStudy.mockResolvedValueOnce({ ok: true, questions: 6 });
    await aiImport.splitAiImportCaseStudy(ENTRY);
    expect(revalidatePath.mock.calls).toEqual([REVIEW]);

    revalidatePath.mockReset();
    lib.splitCaseStudy.mockResolvedValueOnce({ ok: false, code: "split_partial", message: "x" });
    await aiImport.splitAiImportCaseStudy(ENTRY);
    expect(revalidatePath.mock.calls).toEqual([REVIEW]);

    revalidatePath.mockReset();
    lib.splitCaseStudy.mockResolvedValueOnce(REFUSED);
    await aiImport.splitAiImportCaseStudy(ENTRY);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("import: revalidates once imported, and not on a refusal", async () => {
    lib.importBatch.mockResolvedValueOnce({ ok: true, questions: 3, caseStudies: 1 });
    expect(await aiImport.importAiImportBatch({ batchId: CASE_ID })).toEqual({
      ok: true,
      questions: 3,
      caseStudies: 1,
    });
    expect(revalidatePath.mock.calls).toEqual([REVIEW]);

    revalidatePath.mockReset();
    lib.importBatch.mockResolvedValueOnce(REFUSED);
    await aiImport.importAiImportBatch({ batchId: CASE_ID });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("case study actions revalidate the case study page on screen", () => {
  it("starting a step", async () => {
    lib.startStep.mockResolvedValueOnce({ ok: true });
    expect(await caseStudy.startStepItem(CASE_ID, 3, "multiple_choice")).toEqual({ error: "" });
    expect(revalidatePath).toHaveBeenCalledWith(`/author/case-studies/${CASE_ID}`);
  });

  it("publishing", async () => {
    lib.publishCaseStudy.mockResolvedValueOnce({ ok: true });
    expect(await caseStudy.publishCaseStudyAction(CASE_ID)).toEqual({ ok: true });
    expect(revalidatePath).toHaveBeenCalledWith(`/author/case-studies/${CASE_ID}`);
  });
});
