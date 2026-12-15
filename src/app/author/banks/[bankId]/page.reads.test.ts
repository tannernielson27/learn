import { beforeEach, describe, expect, it, vi } from "vitest";
import { roundTrips } from "@/lib/testing/roundTrips";

/**
 * perf-audit #13: how many round trips in a row the quiz page waits on. Every read is faked as a
 * trip (see `roundTrips`); the page's own logic runs for real. The quiz row, its folders and the
 * reads that need neither start together once the author is known.
 */

const BANK = "00000000-0000-4000-8000-0000000000b1";
const FOLDER = "00000000-0000-4000-8000-0000000000f1";

let rt = roundTrips();
let bankRow: { id: string; name: string; library_folder_id?: string | null } | null;
let folders: { id: string; parentId: string | null; name: string }[];
const listed: unknown[][] = [];

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const LIBRARY_FOLDER = "00000000-0000-4000-8000-0000000000e1";
const columns: Record<string, string[]> = {};

const supabase = {
  from: (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const step of ["eq", "order", "limit"]) builder[step] = () => builder;
    builder.select = (selected: string) => {
      (columns[table] ??= []).push(selected);
      return builder;
    };
    builder.maybeSingle = () => rt.trip(table, () => ({ data: bankRow, error: null }));
    // The library's folders, for the quiz's breadcrumbs (`libraryTrailOf` runs for real).
    if (table === "library_folders") {
      builder.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        rt
          .trip(table, () => ({
            data: [{ id: LIBRARY_FOLDER, parent_id: null, name: "Med-Surg", item_banks: [] }],
            error: null,
          }))
          .then(resolve, reject);
    }
    return builder;
  },
};

vi.mock("@/lib/authoring/session", () => ({
  requireAuthor: () => rt.trip("auth", { supabase, orgId: "org", userId: "u", email: "" }),
}));
vi.mock("@/lib/ai/config", () => ({ aiImportEnabled: () => false }));
vi.mock("@/lib/aiImport/upload/access", () => ({ workspaceEnabled: async () => false }));
vi.mock("@/lib/authoring/folderData", () => ({
  listFolders: () => rt.trip("folders", () => folders),
}));
vi.mock("@/lib/supabase/practiceShares", () => ({
  listBankShares: () => rt.trip("shares", []),
}));
vi.mock("@/lib/supabase/classes", () => ({ listClasses: () => rt.trip("classes", []) }));
vi.mock("@/lib/authoring/quizMoveData", () => ({
  readMoveContext: () => rt.trip("moveContext", null),
}));
vi.mock("@/lib/authoring/questionResultsData", () => ({
  readQuizResults: () =>
    rt.trip("results", {
      ok: true,
      rows: {},
      needsALook: ["00000000-0000-4000-8000-0000000000a1"],
    }),
}));
vi.mock("@/lib/authoring/banks", () => ({
  listItems: (...args: unknown[]) => {
    listed.push(args);
    return rt.trip("items", { items: [], total: 0, pageCount: 1 });
  },
  listCaseStudies: () => rt.trip("caseStudies", []),
  listTaggedRows: () => rt.trip("taggedRows", []),
}));

const action = () => vi.fn();
vi.mock("@/app/author/actions", () => ({
  createCaseStudyInBank: action(),
  createFolderInBank: action(),
  deleteFolderInBank: action(),
  moveToFolderInBank: action(),
  renameBank: action(),
  renameFolderInBank: action(),
}));
vi.mock("@/app/author/quizMoveActions", () => ({
  moveToQuizAction: action(),
  turnFolderIntoQuizAction: action(),
}));
vi.mock("@/app/author/archiveActions", () => ({
  archiveSelectedAction: action(),
  restoreCaseStudyAction: action(),
  restoreItemAction: action(),
}));
vi.mock("@/app/author/practice/actions", () => ({
  shareBankWithClass: action(),
  stopSharing: action(),
}));
vi.mock("@/app/live/actions", () => ({ startLiveSession: action() }));

const { default: BankPage } = await import("./page");

const render = (query: Record<string, string> = {}) =>
  rt.run(() =>
    BankPage({
      params: Promise.resolve({ bankId: BANK }),
      searchParams: Promise.resolve(query),
    } as never),
  );

beforeEach(() => {
  rt = roundTrips();
  bankRow = { id: BANK, name: "Cardiac week", library_folder_id: LIBRARY_FOLDER };
  folders = [];
  for (const table of Object.keys(columns)) delete columns[table];
  listed.length = 0;
});

describe("the quiz page's round trips (perf-audit #13)", () => {
  it("reads the quiz row beside its folders and the view-free reads: 3 trips in a row, not 4", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    expect(rt.waveOf("auth")).toBe(1);
    for (const read of ["item_banks", "folders", "shares", "classes", "moveContext", "results"]) {
      expect(rt.waveOf(read)).toBe(2);
    }
    // The breadcrumbs' library folders need the quiz row's folder, so they start beside the list.
    for (const read of ["items", "caseStudies", "taggedRows", "library_folders"]) {
      expect(rt.waveOf(read)).toBe(3);
    }
    expect(result.waves).toBe(3);
    // Each read once: #617's results are one read for the whole quiz, not one per question.
    expect(rt.log).toHaveLength(11);
    expect(rt.log.filter((trip) => trip.name === "results")).toHaveLength(1);
  });

  it("reads the quiz row once, for the page and its breadcrumbs (compute 2026-12)", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    // Before: the page read id and name, then the breadcrumbs read the row again for its folder.
    expect(rt.log.filter((trip) => trip.name === "item_banks")).toHaveLength(1);
    expect(columns.item_banks).toEqual(["id, name, library_folder_id"]);
    // The breadcrumbs still name the folder the quiz sits in.
    expect(JSON.stringify(result.ok && result.value)).toContain("Med-Surg");
  });

  it("does not wait on the results to draw the list: they stream in (#617)", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    // The list is read without the results, which the rows await under their own boundary.
    expect(listed[0]?.[5]).toBeUndefined();
  });

  it("lists only the questions that need a look under Needs a look, from the same one read", async () => {
    const result = await render({ look: "1" });
    expect(result.ok).toBe(true);
    expect(rt.log.filter((trip) => trip.name === "results")).toHaveLength(1);
    const flagged = listed[0]?.[5] as Set<string>;
    expect([...flagged]).toEqual(["00000000-0000-4000-8000-0000000000a1"]);
    expect((listed[0]?.[3] as { look?: true }).look).toBe(true);
  });

  it("is still a 404 for a quiz this author cannot see, whatever the other reads say", async () => {
    bankRow = null;
    folders = [{ id: FOLDER, parentId: null, name: "Week 1" }];
    const result = await render({ folder: FOLDER });
    expect(result.ok).toBe(false);
    expect(!result.ok && (result.error as Error).message).toBe("notFound");
    // Nothing that needs the view is read.
    expect(rt.waveOf("items")).toBeUndefined();
  });

  it("is still a 404 for a folder view in a quiz with no folders", async () => {
    const result = await render({ folder: FOLDER });
    expect(!result.ok && (result.error as Error).message).toBe("notFound");
  });
});
