import { beforeEach, describe, expect, it, vi } from "vitest";
import { roundTrips } from "@/lib/testing/roundTrips";

/**
 * How many round trips in a row the case study builder waits on. Every read is faked as a trip
 * (see `roundTrips`). The case study and the author's classes are both read under RLS and need
 * nothing from each other, so they go out together; the classes are used only for a published
 * case study, and the case study is still the 404 check.
 */

const CASE_STUDY = "00000000-0000-4000-8000-0000000000c5";
const BANK = "00000000-0000-4000-8000-0000000000b1";

let rt = roundTrips();
let row: Record<string, unknown> | null;
let classesFail: boolean;
const CLASSES = [{ id: "00000000-0000-4000-8000-0000000000c1", name: "NUR 310", memberCount: 3 }];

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
    for (const step of ["select", "eq", "order"]) builder[step] = () => builder;
    builder.maybeSingle = () => rt.trip(table, () => ({ data: row, error: null }));
    return builder;
  },
};
vi.mock("@/lib/authoring/session", () => ({
  requireAuthor: () => rt.trip("auth", { supabase, orgId: "org", userId: "u", email: "" }),
}));
vi.mock("@/lib/supabase/classes", () => ({
  listClasses: () =>
    rt.trip("classes", () => {
      if (classesFail) throw new Error("classes could not be read");
      return CLASSES;
    }),
}));
vi.mock("@/app/author/case-studies/[caseStudyId]/actions", () => ({
  publishCaseStudyAction: vi.fn(),
}));
vi.mock("@/app/author/archiveActions", () => ({
  archiveCaseStudyAction: vi.fn(),
  restoreCaseStudyAction: vi.fn(),
}));
vi.mock("@/app/author/duplicateActions", () => ({ duplicateCaseStudyAction: vi.fn() }));
vi.mock("@/app/live/actions", () => ({ startCaseStudyLiveSession: vi.fn() }));

const { default: CaseStudyPage } = await import("./page");

const render = () =>
  rt.run(() =>
    CaseStudyPage({
      params: Promise.resolve({ caseStudyId: CASE_STUDY }),
      searchParams: Promise.resolve({}),
    } as never),
  );

/** Every `classes` prop in the rendered tree, i.e. what the "For a class" select was handed. */
function classProps(node: unknown, found: unknown[] = []): unknown[] {
  if (Array.isArray(node)) {
    for (const child of node) classProps(child, found);
  } else if (node && typeof node === "object" && "props" in node) {
    const props = (node as { props: Record<string, unknown> }).props;
    if ("classes" in props) found.push(props.classes);
    for (const value of Object.values(props)) classProps(value, found);
  }
  return found;
}

beforeEach(() => {
  rt = roundTrips();
  classesFail = false;
  row = {
    id: CASE_STUDY,
    bank_id: BANK,
    title: "Mr. Ortiz, day 2",
    status: "published",
    ehr: {},
    case_study_items: [],
  };
});

describe("the case study builder's round trips", () => {
  it("reads the case study and the classes together: 2 trips in a row, not 3", async () => {
    const result = await render();
    expect(result.ok).toBe(true);
    expect(rt.waveOf("case_studies")).toBe(2);
    expect(rt.waveOf("classes")).toBe(2);
    expect(result.waves).toBe(2);
    expect(classProps(result.ok && result.value)).toEqual([CLASSES]);
  });

  it.each(["draft", "archived"])("offers no class select for a %s case study", async (status) => {
    row = { ...row, status };
    const result = await render();
    expect(result.ok).toBe(true);
    expect(classProps(result.ok && result.value)).toEqual([]);
  });

  it("is still a 404 for a case study this author cannot see, even when classes fail", async () => {
    row = null;
    classesFail = true;
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const result = await render();
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off("unhandledRejection", unhandled);
    expect(!result.ok && (result.error as Error).message).toBe("notFound");
    expect(unhandled).not.toHaveBeenCalled();
  });
});
