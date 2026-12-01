import { beforeEach, describe, expect, it, vi } from "vitest";
import { roundTrips } from "@/lib/testing/roundTrips";

/**
 * How many round trips in a row Import with AI waits on (see `roundTrips`). The workspace's
 * switch, the quiz row and the batch's reads on the service client start together, and are still
 * checked in that order. With no batch in the address the open batch is found first, then read.
 */

const BANK = "00000000-0000-4000-8000-0000000000b1";
const BATCH = "00000000-0000-4000-8000-0000000000c1";

let rt = roundTrips();
let enabled: boolean | "unavailable";
let bankRow: { id: string; name: string } | null;
let open: string | null | "unavailable";
let view: unknown;
let viewThrows: boolean;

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
vi.mock("@/lib/supabase/service", () => ({ createSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/aiImport/upload/state", () => ({
  openBatchId: () => rt.trip("openBatch", () => open),
  readBatchView: () =>
    rt.trip("view", () => {
      if (viewThrows) throw new Error("view down");
      return view;
    }),
  readAllowance: () => rt.trip("allowance", { remainingUsd: 5, remainingPages: null }),
}));
const action = () => vi.fn();
vi.mock("@/app/author/aiImportActions", () => ({
  beginAiImportReading: action(),
  checkAiImportFile: action(),
  discardAiImportBatch: action(),
  finishAiImport: action(),
  registerAiImportFile: action(),
  removeAiImportFile: action(),
  startAiImport: action(),
}));

const { default: UploadPage } = await import("./page");

const render = (query: Record<string, string> = {}) =>
  rt.run(() =>
    UploadPage({
      params: Promise.resolve({ bankId: BANK }),
      searchParams: Promise.resolve(query),
    } as never),
  );

const failure = (result: Awaited<ReturnType<typeof render>>) =>
  !result.ok && (result.error as Error).message;

beforeEach(() => {
  rt = roundTrips();
  enabled = true;
  viewThrows = false;
  bankRow = { id: BANK, name: "Cardiac week" };
  open = BATCH;
  view = { id: BATCH, status: "uploading", files: [] };
});

describe("Import with AI's round trips", () => {
  it("reads a named batch beside the switch and the quiz: 2 trips in a row, not 4", async () => {
    const result = await render({ batch: BATCH });
    expect(result.ok).toBe(true);
    expect(rt.waveOf("auth")).toBe(1);
    for (const name of ["switch", "item_banks", "view", "allowance"]) {
      expect(rt.waveOf(name)).toBe(2);
    }
    expect(rt.waveOf("openBatch")).toBeUndefined();
    expect(result.waves).toBe(2);
  });

  it("finds the open batch beside them, then reads it: 3 trips in a row, not 5", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    for (const name of ["switch", "item_banks", "openBatch", "allowance"]) {
      expect(rt.waveOf(name)).toBe(2);
    }
    expect(rt.waveOf("view")).toBe(3);
    expect(result.waves).toBe(3);
  });

  it("reads no batch view when there is no open batch", async () => {
    open = null;
    const result = await render();
    expect(result.ok).toBe(true);
    expect(rt.waveOf("view")).toBeUndefined();
  });

  it("is a 404 while the switch is off or unreadable, whatever the other reads say", async () => {
    enabled = false;
    bankRow = null;
    open = "unavailable";
    expect(failure(await render())).toBe("notFound");
    rt = roundTrips();
    enabled = "unavailable";
    viewThrows = true;
    expect(failure(await render({ batch: BATCH }))).toBe("notFound");
  });

  it("is a 404 for a quiz this author cannot see, before the batch's failure", async () => {
    bankRow = null;
    open = "unavailable";
    expect(failure(await render())).toBe("notFound");
  });

  it("says the import could not be read once the switch and the quiz pass", async () => {
    open = "unavailable";
    expect(failure(await render())).toBe("the import could not be read");
    rt = roundTrips();
    view = "unavailable";
    expect(failure(await render({ batch: BATCH }))).toBe("the import could not be read");
  });
});
