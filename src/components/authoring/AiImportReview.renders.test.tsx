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
