import { describe, expect, it, vi } from "vitest";
import { recordAtStep } from "@/lib/ngn/chartReveal";
import { FIXTURES, sampleCaseStudy } from "@/lib/ngn/fixtures";
import { caseStudySchema, itemSchema, type Item } from "@/lib/ngn/schemas";
import { loadReviewPage, type ReviewPageStore } from "./reviewPage";

const MC = itemSchema.parse(FIXTURES.multiple_choice.canonical) as Item;
const MR = itemSchema.parse(FIXTURES.multiple_response.canonical) as Item;
if (MC.type !== "multiple_choice" || MR.type !== "multiple_response") throw new Error("fixtures");
const STUDY = caseStudySchema.parse(sampleCaseStudy);
const STEP_2 = STUDY.items[1] as Item;

const STUDENT = "00000000-0000-4000-8000-0000000628d1";
const RUN = "00000000-0000-4000-8000-0000000628a1";
const SEED = "5d0c6a3e-0f6b-4d7e-9b1a-2f3c4d5e6628";
const MC_ROW = "00000000-0000-4000-8000-0000000628f1";
const MR_ROW = "00000000-0000-4000-8000-0000000628f2";
const STEP_ROW = "00000000-0000-4000-8000-0000000628f3";
const CASE = "00000000-0000-4000-8000-0000000628c1";

function fakeStore(overrides: Partial<ReviewPageStore> = {}): ReviewPageStore {
  return {
    header: vi.fn(async () => ({ ok: true as const, run: { runId: RUN, seed: SEED } })),
    slots: vi.fn(async () => ({
      slots: [
        { itemId: MC_ROW, caseStudyId: null, step: null },
        { itemId: MR_ROW, caseStudyId: null, step: null },
        { itemId: STEP_ROW, caseStudyId: CASE, step: 2 },
      ],
      answered: new Set<string>(),
    })),
    items: vi.fn(async () => [
      { rowId: MC_ROW, item: MC },
      { rowId: MR_ROW, item: MR },
      { rowId: STEP_ROW, item: STEP_2 },
    ]),
    caseStudies: vi.fn(async () => [{ id: CASE, title: STUDY.title, ehr: STUDY.ehr }]),
    answers: vi.fn(async () => ({})),
    ...overrides,
  };
}

/** What only a key or a rationale would put in a payload. */
function secretsOf(item: Item): string[] {
  const secrets = [JSON.stringify(item.answerKey)];
  if (item.rationale.general) secrets.push(item.rationale.general.value);
  return secrets;
}

describe("a review run's page (#628)", () => {
  it("reads the header for this student first, then the run's questions with no key", async () => {
    const store = fakeStore();
    const page = await loadReviewPage(store, STUDENT, RUN);
    expect(page.kind).toBe("ready");
    if (page.kind !== "ready") return;
    expect(store.header).toHaveBeenCalledWith(STUDENT, RUN);
    expect(store.slots).toHaveBeenCalledWith(STUDENT, RUN);
    expect(page.view.kind).toBe("review");
    expect(page.view.total).toBe(3);
    const bytes = JSON.stringify(page);
    // The control: the stem is there, so the probe reads the payload the browser gets.
    expect(bytes).toContain(JSON.stringify(MC.stem.value).slice(1, 30));
    for (const item of [MC, MR, STEP_2]) {
      for (const secret of secretsOf(item)) expect(bytes).not.toContain(secret);
    }
    expect(bytes).not.toContain(SEED);
    expect(bytes).not.toContain('"answerKey"');
  });

  it("shows a missed case study step on its own, with the record cut to that step", async () => {
    const page = await loadReviewPage(fakeStore(), STUDENT, RUN);
    if (page.kind !== "ready") throw new Error("not ready");
    const step = page.view.entries.find(
      (entry) => entry.kind === "item" && entry.itemId === STEP_ROW,
    );
    expect(step?.kind).toBe("item");
    if (step?.kind !== "item") return;
    expect(step.record).toEqual(recordAtStep(STUDY.ehr, 2));
    expect(step.context).toContain("Step 2");
  });

  it("is missing for another student's run, or one that is not a review run, and reads nothing else", async () => {
    const store = fakeStore({
      header: vi.fn(async () => ({ ok: false as const, reason: "not_found" as const })),
    });
    expect(await loadReviewPage(store, STUDENT, RUN)).toEqual({ kind: "missing" });
    expect(store.slots).not.toHaveBeenCalled();
    expect(store.items).not.toHaveBeenCalled();
  });

  it("is missing once the run lists nothing (the student left the class), and fails on a failed read", async () => {
    const empty = fakeStore({
      slots: vi.fn(async () => ({ slots: [], answered: new Set<string>() })),
    });
    expect(await loadReviewPage(empty, STUDENT, RUN)).toEqual({ kind: "missing" });
    const failedHeader = fakeStore({
      header: vi.fn(async () => ({ ok: false as const, reason: "failed" as const })),
    });
    expect(await loadReviewPage(failedHeader, STUDENT, RUN)).toEqual({ kind: "failed" });
    expect(
      await loadReviewPage(fakeStore({ items: vi.fn(async () => null) }), STUDENT, RUN),
    ).toEqual({ kind: "failed" });
  });

  it("on a reload, says a missed answer comes back tomorrow, and guesses nothing for a right one", async () => {
    const store = fakeStore({
      answers: vi.fn(async () => ({
        [MC_ROW]: { type: "multiple_choice", optionId: MC.answerKey.correctOptionId },
        [MR_ROW]: { type: "multiple_response", optionIds: [] },
      })),
    });
    const page = await loadReviewPage(store, STUDENT, RUN);
    if (page.kind !== "ready") throw new Error("not ready");
    const answered = (row: string) => {
      const entry = page.view.entries.find((each) => each.kind === "item" && each.itemId === row);
      return entry?.kind === "item" ? entry.answered : null;
    };
    const right = answered(MC_ROW);
    const missed = answered(MR_ROW);
    expect(right?.kind).toBe("scored");
    expect(missed?.kind).toBe("scored");
    if (right?.kind !== "scored" || missed?.kind !== "scored") return;
    expect(right.reveal.review).toBeUndefined();
    expect(missed.reveal.review).toEqual({ kind: "back", days: 1 });
  });
});
