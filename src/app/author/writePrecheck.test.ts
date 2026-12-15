import { beforeEach, describe, expect, it, vi } from "vitest";
import { toMultipleChoiceForm } from "@/lib/authoring/forms/multipleChoice";
import { RATE_LIMIT_ERRORS } from "@/lib/authoring/rateLimit";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { multipleChoiceItemSchema } from "@/lib/ngn/schemas";

/**
 * The authoring writes that the database itself limits (20260921200000: the item triggers charge a
 * `save` or a `publish`, start_case_study_step charges a `step` before anything else), counted
 * round trip by round trip against a fake database that keeps the limit the way the real one
 * does: `take_rate_limit` only asks, and the write is refused with 54000 when there is no room.
 */

const ITEM = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a01";
const CASE = "6e4d4a8f-2b3c-4d5e-9f60-1b2c3d4e5f01";
const ORG = "5d3c3a7e-1a2b-4c3d-8e5f-0a1b2c3d4e01";
const LIMIT = { code: "54000", message: "that is too many save calls in a minute" };

let limited = false;
/** Every request the action makes, in order: `rpc:<name>` or `<table>.<select|update|insert>`. */
const trips: string[] = [];
/** The writes that went through. */
const written: string[] = [];

function table(name: string) {
  let op = "select";
  const chain: Record<string, unknown> = {};
  for (const step of ["eq", "order", "limit", "in"]) chain[step] = () => chain;
  chain.select = () => chain;
  chain.update = () => ((op = "update"), chain);
  chain.insert = () => ((op = "insert"), chain);
  const answer = () => {
    trips.push(`${name}.${op}`);
    if (op === "select") {
      if (name === "items") return { data: { answer_key_confirmed: true }, error: null };
      return { data: null, error: null };
    }
    if (limited) return { data: null, error: LIMIT };
    written.push(`${name}.${op}`);
    return { data: op === "update" ? [{ id: ITEM }] : null, error: null };
  };
  chain.maybeSingle = async () => answer();
  chain.then = (resolve: (value: unknown) => unknown) => resolve(answer());
  return chain;
}

const supabase = {
  from: (name: string) => table(name),
  rpc: async (name: string) => {
    trips.push(`rpc:${name}`);
    if (name === "take_rate_limit") return { data: !limited, error: null };
    if (name === "start_case_study_step") {
      if (limited) return { data: null, error: { ...LIMIT, message: "too many step calls" } };
      written.push(name);
      return { data: ITEM, error: null };
    }
    return { data: null, error: { code: "XX000" } };
  },
};

vi.mock("@/lib/authoring/writer", () => ({
  requireWriter: async () => ({ supabase, orgId: ORG, userId: "u", email: "" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const items = await import("./items/[itemId]/actions");
const caseStudies = await import("./case-studies/[caseStudyId]/actions");

const item = multipleChoiceItemSchema.parse({ ...FIXTURES.multiple_choice.canonical, id: ITEM });

beforeEach(() => {
  limited = false;
  trips.length = 0;
  written.length = 0;
});

describe("saving a question's draft", () => {
  const save = () => items.saveMultipleChoiceDraft(ITEM, toMultipleChoiceForm(item));

  it("is 2 round trips (the step pin and the write), not 3: the write is the limit", async () => {
    expect(await save()).toEqual({ ok: true });
    expect(trips).toEqual(["case_study_items.select", "items.update"]);
    expect(written).toEqual(["items.update"]);
  });

  it("still tells a limited author the same words, and writes nothing", async () => {
    limited = true;
    expect(await save()).toEqual({ ok: false, error: RATE_LIMIT_ERRORS.limited });
    expect(written).toEqual([]);
  });
});

describe("publishing a question", () => {
  const publish = () => items.publishMultipleChoice(ITEM, item);

  it("is 5 round trips, not 6: the publish write is the limit", async () => {
    expect(await publish()).toEqual({ ok: true });
    expect(trips).toEqual([
      "items.select",
      "item_versions.select",
      "case_study_items.select",
      "items.update",
      "item_versions.insert",
    ]);
    expect(written).toEqual(["items.update", "item_versions.insert"]);
  });

  it("still tells a limited author the same words, and writes nothing", async () => {
    limited = true;
    expect(await publish()).toEqual({ ok: false, error: RATE_LIMIT_ERRORS.limited });
    expect(written).toEqual([]);
  });
});

describe("starting a case study step", () => {
  const start = () => caseStudies.startStepItem(CASE, 2, "multiple_choice");

  it("is 1 round trip, not 2: the function charges the step before anything else", async () => {
    expect(await start()).toEqual({ error: "" });
    expect(trips).toEqual(["rpc:start_case_study_step"]);
  });

  it("still tells a limited author the same words, and writes nothing", async () => {
    limited = true;
    expect(await start()).toEqual({ error: RATE_LIMIT_ERRORS.limited });
    expect(written).toEqual([]);
  });
});

describe("the writes the database does not limit keep their pre-check", () => {
  it("asks before saving a case study's record", async () => {
    limited = true;
    expect(await caseStudies.saveCaseStudyRecord(CASE, {})).toEqual({
      ok: false,
      error: RATE_LIMIT_ERRORS.limited,
    });
    expect(trips).toEqual(["rpc:take_rate_limit"]);
  });

  it("asks before publishing a case study", async () => {
    limited = true;
    expect(await caseStudies.publishCaseStudyAction(CASE)).toEqual({
      ok: false,
      error: RATE_LIMIT_ERRORS.limited,
    });
    expect(trips).toEqual(["rpc:take_rate_limit"]);
  });
});
