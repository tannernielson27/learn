import { describe, expect, it } from "vitest";
import { FIXTURES } from "@/lib/ngn/fixtures";
import type { Item } from "@/lib/ngn/schemas";
import { toItemRow } from "@/lib/supabase/itemRows";
import {
  parsePublishRequest,
  planPublish,
  PUBLISH_ALL,
  PUBLISH_LIMIT,
  publishConfirmTitle,
  publishSummary,
  stayLines,
  type DraftRow,
} from "./bulkPublish";

const A = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a01";
const B = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a02";
const C = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a03";
const D = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a04";

function draft(id: string, item: Item, overrides: Partial<DraftRow> = {}): DraftRow {
  // A stored draft carries its own id in its content, as the editor saves it.
  return {
    id,
    ...toItemRow({ ...item, id } as Item),
    answer_key_confirmed: true,
    ai_drafted: [],
    ...overrides,
  };
}

const ready = FIXTURES.multiple_choice.canonical as Item;

describe("parsePublishRequest", () => {
  it("reads Publish all drafts", () => {
    const data = new FormData();
    data.set(PUBLISH_ALL, "1");
    data.append("item", "not-an-id");
    expect(parsePublishRequest(data)).toEqual({ ok: true, all: true });
  });

  it("reads the checked questions once each", () => {
    const data = new FormData();
    data.append("item", A);
    data.append("item", A);
    data.append("item", B);
    data.append("caseStudy", C);
    expect(parsePublishRequest(data)).toEqual({ ok: true, all: false, itemIds: [A, B] });
  });

  it("refuses an empty, unreadable or oversized selection", () => {
    expect(parsePublishRequest(new FormData())).toEqual({
      ok: false,
      error: "Select at least one question to publish.",
    });
    const bad = new FormData();
    bad.append("item", "nope");
    expect(parsePublishRequest(bad).ok).toBe(false);
    const many = new FormData();
    for (let index = 0; index <= PUBLISH_LIMIT; index += 1) many.append("item", A);
    expect(parsePublishRequest(many)).toEqual({
      ok: false,
      error: `Publish at most ${PUBLISH_LIMIT} at a time.`,
    });
  });
});

describe("planPublish", () => {
  it("publishes a ready draft at one past its latest snapshot, sharing a write when unchanged", () => {
    const plan = planPublish([draft(A, ready)], new Map([[A, 3]]), new Map());
    expect(plan.stays).toEqual({ incomplete: 0, noRationale: 0, keyUnconfirmed: 0 });
    expect(plan.publish).toHaveLength(1);
    const [entry] = plan.publish;
    expect(entry).toMatchObject({ id: A, version: 4, unchanged: true });
    expect(entry!.item.id).toBe(A);
    expect(entry!.item.version).toBe(4);
  });

  it("starts a never-published draft at version 1", () => {
    const plan = planPublish([draft(A, ready)], new Map(), new Map());
    expect(plan.publish[0]!.version).toBe(1);
  });

  it("keeps back drafts that are incomplete, lack a rationale, or have an unconfirmed key", () => {
    const plan = planPublish(
      [
        draft(A, ready, { content: {} }),
        draft(B, { ...ready, rationale: {} } as Item),
        draft(C, ready, { answer_key_confirmed: false }),
        draft(D, ready, { type: "not_a_type" }),
      ],
      new Map(),
      new Map(),
    );
    expect(plan.publish).toEqual([]);
    expect(plan.stays).toEqual({ incomplete: 2, noRationale: 1, keyUnconfirmed: 1 });
  });

  it("rewrites a step whose stored step differs from its position", () => {
    const step = { ...FIXTURES.ordered_response.canonical, cjmmStep: 2 } as Item;
    const plan = planPublish([draft(A, step)], new Map(), new Map([[A, 5]]));
    expect(plan.publish[0]).toMatchObject({ unchanged: false });
    expect(plan.publish[0]!.item.cjmmStep).toBe(5);
    expect(plan.publish[0]!.row.cjmm_step).toBe(5);
  });

  it("rewrites a draft whose stored content carries another id", () => {
    const row = { ...draft(A, ready), id: B };
    const plan = planPublish([row], new Map(), new Map());
    expect(plan.publish[0]).toMatchObject({ id: B, unchanged: false });
    expect(plan.publish[0]!.item.id).toBe(B);
  });

  it("carries the stored AI marks into the snapshot", () => {
    const plan = planPublish([draft(A, ready, { ai_drafted: ["general"] })], new Map(), new Map());
    expect(plan.publish[0]!.aiDrafted).toEqual(["general"]);
  });
});

describe("words", () => {
  it("says how many published and why the rest stayed", () => {
    expect(publishSummary(0)).toBe("Nothing was published.");
    expect(publishSummary(1)).toBe("Published 1 question.");
    expect(publishSummary(3)).toBe("Published 3 questions.");
    expect(stayLines({ incomplete: 1, noRationale: 2, keyUnconfirmed: 0 })).toEqual([
      "1 question is not complete yet. Open it to see what is missing.",
      "2 questions have no rationale yet. Write one for each, then publish.",
    ]);
    expect(stayLines({ incomplete: 0, noRationale: 0, keyUnconfirmed: 2 })[0]).toMatch(
      /Confirm answer key/,
    );
    expect(publishConfirmTitle(1)).toBe("Publish 1 draft?");
    expect(publishConfirmTitle(4)).toBe("Publish 4 drafts?");
  });
});
