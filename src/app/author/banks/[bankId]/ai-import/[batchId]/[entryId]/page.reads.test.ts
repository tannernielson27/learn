import { beforeEach, describe, expect, it, vi } from "vitest";
import { roundTrips } from "@/lib/testing/roundTrips";

/**
 * How many round trips in a row the imported question's editor waits on (see `roundTrips`). The
 * workspace's switch, the quiz row and the staged question start together, and are still checked
 * in that order.
 */

const BANK = "00000000-0000-4000-8000-0000000000b1";
const BATCH = "00000000-0000-4000-8000-0000000000c1";
const ENTRY = "00000000-0000-4000-8000-0000000000d1";

let rt = roundTrips();
let enabled: boolean | "unavailable";
let bankRow: { id: string; name: string } | null;
let read: unknown;
let readThrows: boolean;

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
vi.mock("@/lib/aiImport/review/fixRead", () => ({
  readFixEntry: () =>
    rt.trip("entry", () => {
      if (readThrows) throw new Error("entry down");
      return read;
    }),
}));
vi.mock("@/app/author/aiImportFixActions", () => ({ saveAiImportEntryFix: vi.fn() }));
vi.mock("@/components/authoring/editorFor", () => ({ editorFor: () => ({ kind: "editor" }) }));

const { default: EntryPage } = await import("./page");

const render = () =>
  rt.run(() =>
    EntryPage({
      params: Promise.resolve({ bankId: BANK, batchId: BATCH, entryId: ENTRY }),
      searchParams: Promise.resolve({}),
    } as never),
  );

const failure = (result: Awaited<ReturnType<typeof render>>) =>
  !result.ok && (result.error as Error).message;

const entry = {
  id: ENTRY,
  type: "multiple_choice",
  start: {},
  version: 1,
  status: "ready",
  reasons: [],
  sourceExcerpt: "",
  sourcePages: null,
  fileName: "notes.pdf",
  number: 1,
  next: null,
};

beforeEach(() => {
  rt = roundTrips();
  enabled = true;
  readThrows = false;
  bankRow = { id: BANK, name: "Cardiac week" };
  read = { batchStatus: "review", entry };
});

describe("the imported question editor's round trips", () => {
  it("reads the switch, the quiz and the question together: 2 trips in a row, not 4", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    expect(rt.waveOf("auth")).toBe(1);
    for (const name of ["switch", "item_banks", "entry"]) expect(rt.waveOf(name)).toBe(2);
    expect(result.waves).toBe(2);
    expect(rt.log).toHaveLength(4);
  });

  it("is a 404 while the switch is off or unreadable, whatever the other reads say", async () => {
    enabled = false;
    bankRow = null;
    read = "unavailable";
    expect(failure(await render())).toBe("notFound");
    rt = roundTrips();
    enabled = "unavailable";
    readThrows = true;
    expect(failure(await render())).toBe("notFound");
  });

  it("is a 404 for a quiz this author cannot see, before the question's failure", async () => {
    bankRow = null;
    readThrows = true;
    expect(failure(await render())).toBe("notFound");
  });

  it("says the question could not be read once the switch and the quiz pass", async () => {
    read = "unavailable";
    expect(failure(await render())).toBe("the question could not be read");
  });

  it("is a 404 for a question it cannot find, and sends a reading batch back", async () => {
    read = null;
    expect(failure(await render())).toBe("notFound");
    rt = roundTrips();
    read = { batchStatus: "parsing", entry: null };
    expect(failure(await render())).toBe(`redirect:/author/banks/${BANK}/ai-import?batch=${BATCH}`);
  });
});
