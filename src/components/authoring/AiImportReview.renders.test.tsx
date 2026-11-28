import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toListEntry } from "@/lib/authoring/aiImportPreview";
import type { ReviewEntryView, ReviewListEntry } from "@/lib/authoring/aiImportReview";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { AiImportReview, type AiImportReviewActions } from "./AiImportReview";

/**
 * How many previews a change on one card draws again. Each card mounts a whole player, so a drop
 * or a restore must redraw that card alone, not the batch. The preview is stood in for by a stub
 * that counts its renders; the cards and the screen run for real.
 */

const renders: string[] = [];
vi.mock("./AiImportEntryPreview", () => ({
  AiImportEntryPreview: ({ label }: { label: string }) => {
    renders.push(label);
    return <p>Preview of {label}</p>;
  },
}));
const refresh = vi.fn();
// Next's `useRouter` is memoized (one object while the router and layout stay), so this one is too.
const router = { refresh, push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./aiImportRequests", () => ({ postJson: vi.fn(), uploadToStorage: vi.fn() }));

const BANK = "00000000-0000-4000-8000-0000000000d1";
const BATCH = "00000000-0000-4000-8000-0000000000b1";

// The review is sent each entry as the server's review read builds it (`toListEntry`).
const entry = (index: number, over: Partial<ReviewEntryView> = {}): ReviewListEntry =>
  toListEntry({
    id: `e${index}`,
    version: 1,
    position: index,
    kind: "item",
    type: "multiple_choice",
    status: "ready",
    reasons: [],
    sourceExcerpt: "Source words.",
    item: FIXTURES.multiple_choice.canonical,
    group: null,
    ...over,
  });

const BATCH_OF_20 = Array.from({ length: 20 }, (_, index) =>
  entry(index, index === 7 ? { status: "dropped" } : {}),
);

const actions = (): AiImportReviewActions => ({
  drop: vi.fn(async (input) => ({
    ok: true as const,
    version: input.version + 1,
    status: "dropped" as const,
  })),
  restore: vi.fn(async (input) => ({
    ok: true as const,
    version: input.version + 1,
    status: "ready" as const,
  })),
});

const view = (entries: ReviewListEntry[], act: AiImportReviewActions) => (
  <AiImportReview
    bankId={BANK}
    quizName="Cardiac"
    batchId={BATCH}
    fileNames={["Cardiac.md"]}
    entries={entries}
    actions={act}
  />
);

const card = (heading: string) => screen.getByRole("article", { name: new RegExp(`^${heading}$`) });

beforeEach(() => {
  renders.length = 0;
  refresh.mockClear();
});

describe("redrawing one card of a 20-question batch", () => {
  it("draws 19 previews to begin with (one question is dropped)", () => {
    render(view(BATCH_OF_20, actions()));
    expect(renders).toHaveLength(19);
  });

  it("redraws no other card's preview when one question is dropped", async () => {
    const user = userEvent.setup();
    render(view(BATCH_OF_20, actions()));
    renders.length = 0;
    await user.click(within(card("Question 3")).getByRole("button", { name: "Drop" }));
    expect(await within(card("Question 3")).findByText("Dropped.")).toBeInTheDocument();
    // Question 3's own pending state redraws its preview once; it then shows none. No other card.
    expect(renders.filter((label) => label !== "Question 3")).toEqual([]);
    expect(renders.length).toBeLessThanOrEqual(1);
  });

  it("draws the restored question's preview again, and only that one", async () => {
    const user = userEvent.setup();
    render(view(BATCH_OF_20, actions()));
    renders.length = 0;
    await user.click(within(card("Question 8")).getByRole("button", { name: "Restore" }));
    expect(await within(card("Question 8")).findByText("Preview of Question 8")).toBeVisible();
    expect(renders).toEqual(["Question 8"]);
  });

  it("redraws a question the server sends again changed, and leaves the others", () => {
    // The same actions: only the entries changed.
    const act = actions();
    const { rerender } = render(view(BATCH_OF_20, act));
    renders.length = 0;
    const next = BATCH_OF_20.map((one, index) =>
      index === 4
        ? entry(4, { version: 2, item: { ...FIXTURES.multiple_choice.canonical, id: "new" } })
        : one,
    );
    rerender(view(next, act));
    expect(renders).toEqual(["Question 5"]);
  });

  it("redraws no card when router.refresh sends the same entries as new objects", () => {
    const act = actions();
    const { rerender } = render(view(BATCH_OF_20, act));
    renders.length = 0;
    // What a refresh does: the server sends every entry again, equal but not the same object.
    rerender(view(structuredClone(BATCH_OF_20), act));
    expect(renders).toEqual([]);
  });

  const cloneWith = (index: number, over: Partial<ReviewListEntry>) =>
    structuredClone(BATCH_OF_20).map((one, place) => (place === index ? { ...one, ...over } : one));

  it("redraws a refreshed question whose status changed, and shows the new status", () => {
    const act = actions();
    const { rerender } = render(view(BATCH_OF_20, act));
    renders.length = 0;
    rerender(view(cloneWith(4, { status: "needs_fix", version: 2 }), act));
    expect(renders).toEqual(["Question 5"]);
    expect(within(card("Question 5")).getByTestId("entry-status")).toHaveTextContent("Needs a fix");
  });

  it("redraws a refreshed question whose version alone changed", () => {
    const act = actions();
    const { rerender } = render(view(BATCH_OF_20, act));
    renders.length = 0;
    rerender(view(cloneWith(4, { version: 2 }), act));
    expect(renders).toEqual(["Question 5"]);
  });

  it("redraws a refreshed question whose reasons changed, and lists the new reason", () => {
    const act = actions();
    const { rerender } = render(view(BATCH_OF_20, act));
    renders.length = 0;
    const reasons = [{ code: "duplicate", message: "Same as Question 1." }];
    rerender(view(cloneWith(4, { reasons }), act));
    expect(renders).toEqual(["Question 5"]);
    expect(within(card("Question 5")).getByText("Same as Question 1.")).toBeVisible();
  });

  it("redraws a refreshed question whose content changed under the same version", () => {
    const act = actions();
    const { rerender } = render(view(BATCH_OF_20, act));
    renders.length = 0;
    // The server works the edited question's preview out again; the version stays.
    const item = { ...FIXTURES.multiple_choice.canonical, id: "edited" };
    rerender(view(cloneWith(4, { preview: entry(4, { item }).preview }), act));
    expect(renders).toEqual(["Question 5"]);
  });

  it("redraws the two refreshed questions whose headings changed, under their new headings", () => {
    const act = actions();
    const { rerender } = render(view(BATCH_OF_20, act));
    renders.length = 0;
    // e3 and e4 swap places in the file, so "Question 4" and "Question 5" swap cards.
    const next = structuredClone(BATCH_OF_20).map((one) =>
      one.id === "e3" ? { ...one, position: 4 } : one.id === "e4" ? { ...one, position: 3 } : one,
    );
    rerender(view(next, act));
    expect([...renders].sort()).toEqual(["Question 4", "Question 5"]);
    expect(card("Question 4")).toHaveAttribute("id", "entry-e4");
    expect(card("Question 5")).toHaveAttribute("id", "entry-e3");
  });

  it("redraws every card when the filter changes, since each card's links carry it", async () => {
    const user = userEvent.setup();
    render(view(BATCH_OF_20, actions()));
    renders.length = 0;
    await act(async () => {
      await user.click(screen.getByRole("button", { name: /^Ready/ }));
    });
    expect(renders).toHaveLength(19);
  });
});
