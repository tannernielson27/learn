import { beforeEach, describe, expect, it, vi } from "vitest";
import { roundTrips } from "@/lib/testing/roundTrips";

/**
 * How many round trips in a row the AI import review waits on. Every read is faked as a trip (see
 * `roundTrips`). The workspace's switch, the quiz row and the batch need only the workspace and
 * the ids in the address, so they start together; they are still checked in that order, and a
 * later read's failure is not seen until the checks before it pass.
 */

const BANK = "00000000-0000-4000-8000-0000000000b1";
const BATCH = "00000000-0000-4000-8000-0000000000c1";

let rt = roundTrips();
let enabled: boolean | "unavailable";
let bankRow: { id: string; name: string } | null;
let batch: unknown;
let batchThrows: boolean;

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const supabase = {
  from: (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const step of ["select", "eq"]) builder[step] = () => builder;
    builder.maybeSingle = () => rt.trip(table, () => ({ data: bankRow, error: null }));
    return builder;
  },
};

vi.mock("@/lib/authoring/session", () => ({
  requireAuthor: () => rt.trip("auth", { supabase, orgId: "org", userId: "u", email: "" }),
}));
vi.mock("@/lib/ai/config", async (original) => ({
  ...(await original<typeof import("@/lib/ai/config")>()),
  aiImportEnabled: () => true,
}));
vi.mock("@/lib/aiImport/upload/access", () => ({
  workspaceEnabled: () => rt.trip("switch", () => enabled),
}));
vi.mock("@/lib/aiImport/review/read", () => ({
  readReviewBatch: () =>
    rt.trip("batch", () => {
      if (batchThrows) throw new Error("batch down");
      return batch;
    }),
}));
const action = () => vi.fn();
vi.mock("@/app/author/aiImportActions", () => ({
  discardAiImportBatch: action(),
  dropAiImportEntries: action(),
  dropAiImportEntry: action(),
  importAiImportBatch: action(),
  restoreAiImportEntry: action(),
  splitAiImportCaseStudy: action(),
}));

const { default: ReviewPage } = await import("./page");

const render = () =>
  rt.run(() =>
    ReviewPage({
      params: Promise.resolve({ bankId: BANK, batchId: BATCH }),
      searchParams: Promise.resolve({}),
    } as never),
  );

const failure = (result: Awaited<ReturnType<typeof render>>) =>
  !result.ok && (result.error as Error).message;

beforeEach(() => {
  rt = roundTrips();
  enabled = true;
  batchThrows = false;
  bankRow = { id: BANK, name: "Cardiac week" };
  batch = { id: BATCH, status: "review", fileNames: [], entries: [], answers: [] };
});

describe("the AI import review's round trips", () => {
  it("reads the switch, the quiz and the batch together: 2 trips in a row, not 4", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    expect(rt.waveOf("auth")).toBe(1);
    for (const read of ["switch", "item_banks", "batch"]) expect(rt.waveOf(read)).toBe(2);
    expect(result.waves).toBe(2);
    expect(rt.log).toHaveLength(4);
  });

  it("is a 404 while the workspace's switch is off, whatever the quiz and batch say", async () => {
    enabled = false;
    bankRow = null;
    batch = "unavailable";
    expect(failure(await render())).toBe("notFound");
  });

  it("is a 404 when the switch cannot be read, though the batch read failed too", async () => {
    enabled = "unavailable";
    batchThrows = true;
    expect(failure(await render())).toBe("notFound");
  });

  it("is a 404 for a quiz this author cannot see, before the batch's failure", async () => {
    bankRow = null;
    batch = "unavailable";
    expect(failure(await render())).toBe("notFound");
  });

  it("says the batch could not be read once the switch and the quiz pass", async () => {
    batch = "unavailable";
    expect(failure(await render())).toBe("the import could not be read");
  });

  it("is a 404 for a batch of another workspace or quiz", async () => {
    batch = null;
    expect(failure(await render())).toBe("notFound");
  });

  it("still sends a batch that is reading back to the upload page", async () => {
    batch = { id: BATCH, status: "parsing", fileNames: [], entries: [], answers: [] };
    expect(failure(await render())).toBe(`redirect:/author/banks/${BANK}/ai-import?batch=${BATCH}`);
  });
});
