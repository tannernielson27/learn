import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { FIXTURES } from "@/lib/ngn/fixtures";
import type { Item } from "@/lib/ngn/schemas";
import type { Database } from "@/lib/supabase/database.types";
import { toItemRow } from "@/lib/supabase/itemRows";
import { PUBLISH_DRAFTS_ERRORS, PUBLISH_LIMIT, type DraftRow } from "./bulkPublish";
import { publishDrafts } from "./bulkPublishData";
import { RATE_LIMIT_ERRORS } from "./rateLimit";

const BANK = "6e4d4a8f-2b3c-4d5e-9f60-1b2c3d4e5f01";
const ORG = "5d3c3a7e-1a2b-4c3d-8e5f-0a1b2c3d4e01";
const A = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a01";
const B = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a02";
const C = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a03";
const STEP = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a04";

interface Call {
  table: string;
  steps: [string, unknown[]][];
}
type Result = { data?: unknown; error?: { code?: string } | null };

function fakeClient(answer: (call: Call) => Result) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const call: Call = { table, steps: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => {
          const result = answer(call);
          return Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(
            resolve,
            reject,
          );
        },
      };
      for (const step of ["select", "update", "insert", "eq", "in", "order", "limit"]) {
        builder[step] = (...args: unknown[]) => {
          call.steps.push([step, args]);
          return builder;
        };
      }
      return builder;
    },
  };
  return { client: client as unknown as SupabaseClient<Database>, calls };
}

const has = (call: Call, step: string) => call.steps.some(([name]) => name === step);
const arg = (call: Call, step: string) => call.steps.find(([name]) => name === step)?.[1];

function draft(id: string, item: Item, overrides: Partial<DraftRow> = {}): DraftRow {
  return {
    id,
    ...toItemRow({ ...item, id } as Item),
    answer_key_confirmed: true,
    ai_drafted: [],
    ...overrides,
  };
}

const ready = FIXTURES.multiple_choice.canonical as Item;
const step = { ...FIXTURES.ordered_response.canonical, cjmmStep: 2 } as Item;

/** The client for one press: the drafts read, their history, their pins, and how writes answer. */
function scenario(
  drafts: DraftRow[],
  options: {
    versions?: { item_id: string; version: number }[];
    pins?: { item_id: string; position: number }[];
    write?: (call: Call) => Result;
    insert?: Result;
  } = {},
) {
  return fakeClient((call) => {
    if (call.table === "items" && has(call, "update")) {
      if (options.write) return options.write(call);
      return { data: (arg(call, "in")?.[1] as string[] | undefined)?.map((id) => ({ id })) ?? [] };
    }
    if (call.table === "items") return { data: drafts };
    if (call.table === "item_versions" && has(call, "insert")) return options.insert ?? {};
    if (call.table === "item_versions") return { data: options.versions ?? [] };
    if (call.table === "case_study_items") return { data: options.pins ?? [] };
    return {};
  });
}

/** An individual rewrite filters on its id with eq, not in. */
function rewriteAnswer(call: Call): Result {
  const id = call.steps.find(([name, args]) => name === "eq" && args[0] === "id")?.[1][1];
  return { data: id ? [{ id }] : (arg(call, "in")?.[1] as string[]).map((each) => ({ id: each })) };
}

describe("publishDrafts", () => {
  it("publishes ready drafts in one write per version and records every snapshot at once", async () => {
    const { client, calls } = scenario(
      [draft(A, ready), draft(B, ready), draft(C, ready, { rationale: {} })],
      {
        versions: [
          { item_id: B, version: 1 },
          { item_id: B, version: 2 },
        ],
      },
    );
    const outcome = await publishDrafts(client, { bankId: BANK, orgId: ORG, itemIds: null });

    expect(outcome).toEqual({
      published: 2,
      refusals: ["1 question has no rationale yet. Write one, then publish."],
      more: false,
      failed: false,
    });
    const writes = calls.filter((call) => call.table === "items" && has(call, "update"));
    expect(writes.map((call) => arg(call, "update")?.[0])).toEqual([
      { status: "published", version: 1 },
      { status: "published", version: 3 },
    ]);
    for (const write of writes) {
      expect(write.steps).toContainEqual(["eq", ["bank_id", BANK]]);
      expect(write.steps).toContainEqual(["eq", ["status", "draft"]]);
    }
    const insert = calls.find((call) => call.table === "item_versions" && has(call, "insert"));
    const rows = arg(insert!, "insert")?.[0] as {
      item_id: string;
      version: number;
      org_id: string;
    }[];
    expect(rows.map((row) => [row.item_id, row.version, row.org_id])).toEqual([
      [A, 1, ORG],
      [B, 3, ORG],
    ]);
  });

  it("reads only the given drafts of this quiz, in quiz order, one past the limit", async () => {
    const { client, calls } = scenario([draft(A, ready)]);
    await publishDrafts(client, { bankId: BANK, orgId: ORG, itemIds: [A] });
    const read = calls[0]!;
    expect(read.steps).toContainEqual(["eq", ["bank_id", BANK]]);
    expect(read.steps).toContainEqual(["eq", ["status", "draft"]]);
    expect(read.steps).toContainEqual(["in", ["id", [A]]]);
    expect(read.steps).toContainEqual(["limit", [PUBLISH_LIMIT + 1]]);
  });

  it("rewrites a case study step whose stored step is not its position", async () => {
    const { client, calls } = scenario([draft(STEP, step)], {
      pins: [{ item_id: STEP, position: 5 }],
      write: rewriteAnswer,
    });
    const outcome = await publishDrafts(client, { bankId: BANK, orgId: ORG, itemIds: null });
    expect(outcome.published).toBe(1);
    const write = calls.find((call) => call.table === "items" && has(call, "update"))!;
    expect(arg(write, "update")?.[0]).toMatchObject({
      status: "published",
      cjmm_step: 5,
      version: 1,
    });
  });

  it("stops at the save limit and publishes nothing after it", async () => {
    const { client, calls } = scenario([draft(A, ready)], {
      write: () => ({ error: { code: "54000" } }),
    });
    const outcome = await publishDrafts(client, { bankId: BANK, orgId: ORG, itemIds: null });
    expect(outcome.published).toBe(0);
    expect(outcome.refusals).toEqual([RATE_LIMIT_ERRORS.limited]);
    expect(calls.some((call) => call.table === "item_versions" && has(call, "insert"))).toBe(false);
  });

  it("says when the history could not be recorded", async () => {
    const { client } = scenario([draft(A, ready)], { insert: { error: { code: "XX000" } } });
    const outcome = await publishDrafts(client, { bankId: BANK, orgId: ORG, itemIds: null });
    expect(outcome.published).toBe(1);
    expect(outcome.refusals).toEqual([PUBLISH_DRAFTS_ERRORS.history]);
  });

  it("publishes one press's worth and says there are more", async () => {
    const ids = Array.from(
      { length: PUBLISH_LIMIT + 1 },
      (_, index) => `7f5e5b90-3c4d-4e6f-8a71-${index.toString(16).padStart(12, "0")}`,
    );
    const { client } = scenario(ids.map((id) => draft(id, ready)));
    const outcome = await publishDrafts(client, { bankId: BANK, orgId: ORG, itemIds: null });
    expect(outcome.published).toBe(PUBLISH_LIMIT);
    expect(outcome.more).toBe(true);
    expect(outcome.refusals).toEqual([PUBLISH_DRAFTS_ERRORS.more]);
  });

  it("reports a failed read, and nothing to do when there are no drafts", async () => {
    const failed = fakeClient(() => ({ error: { code: "XX000" } }));
    expect(
      await publishDrafts(failed.client, { bankId: BANK, orgId: ORG, itemIds: null }),
    ).toMatchObject({ failed: true, published: 0 });
    const empty = scenario([]);
    expect(await publishDrafts(empty.client, { bankId: BANK, orgId: ORG, itemIds: null })).toEqual({
      published: 0,
      refusals: [],
      more: false,
      failed: false,
    });
    const historyFailed = fakeClient((call) =>
      call.table === "items" ? { data: [draft(A, ready)] } : { error: { code: "XX000" } },
    );
    expect(
      await publishDrafts(historyFailed.client, { bankId: BANK, orgId: ORG, itemIds: null }),
    ).toMatchObject({ failed: true });
  });

  it("counts a refused rewrite and goes on with the rest", async () => {
    let first = true;
    const { client } = scenario([draft(STEP, step), draft(C, step)], {
      pins: [
        { item_id: STEP, position: 5 },
        { item_id: C, position: 4 },
      ],
      write: (call) => {
        if (first) {
          first = false;
          return { error: { code: "23514" } };
        }
        return rewriteAnswer(call);
      },
    });
    const outcome = await publishDrafts(client, { bankId: BANK, orgId: ORG, itemIds: null });
    expect(outcome.published).toBe(1);
    expect(outcome.refusals).toEqual([PUBLISH_DRAFTS_ERRORS.failed]);
  });
});
