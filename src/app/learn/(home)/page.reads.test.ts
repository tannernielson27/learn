import { beforeEach, describe, expect, it, vi } from "vitest";
import { roundTrips } from "@/lib/testing/roundTrips";

/**
 * perf-audit #15: how many round trips in a row the student home waits on. Every read is faked as
 * a trip (see `roundTrips`); the page's own logic runs for real. The attempt counts need only the
 * open assignments, so they follow that read rather than waiting for the history, which is a chain
 * of its own (the submit at close, then the reads after it).
 */

const ASSIGNMENT = "00000000-0000-4000-8000-0000000000a1";

let rt = roundTrips();
let open: { id: string }[] | null;
// #628: the student's own review count, for the Review card.
let reviewDue: () => unknown;
// #627: what the page hands `after()`, to run once the response has gone.
let scheduled: Array<() => unknown> = [];
const fill = vi.fn(async () => undefined);

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const supabase = { auth: { getClaims: () => rt.trip("claims", { data: { claims: {} } }) } };

vi.mock("@/lib/classes/viewer", () => ({
  requireStudent: () => rt.trip("auth", { supabase, userId: "u", email: "" }),
}));
vi.mock("@/lib/supabase/service", () => ({ createSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/assignments/attemptStore", () => ({ historyStore: () => ({}) }));
vi.mock("@/lib/assignments/history", () => ({
  // The submit at close, then the four reads after it: two trips in a row at the least.
  loadStudentRecord: () =>
    rt
      .trip("submitAtClose", undefined)
      .then(() => rt.trip("history", { history: [], steps: null })),
}));
vi.mock("@/lib/supabase/classInvites", () => ({ myClasses: () => rt.trip("classes", []) }));
vi.mock("@/lib/supabase/assignments", () => ({
  listOpenAssignments: () => rt.trip("openAssignments", () => open),
}));
vi.mock("@/lib/supabase/attempts", () => ({
  listMyAttemptProgress: (_client: unknown, ids: string[]) =>
    rt.trip("attemptProgress", () => (ids.length === 0 ? new Map() : null)),
}));
vi.mock("@/lib/supabase/practice", () => ({ readMyPracticeBanks: () => rt.trip("practice", []) }));
vi.mock("@/lib/supabase/liveResults", () => ({ readMyLiveResults: () => rt.trip("live", []) }));
vi.mock("@/lib/practice/store", () => ({ reviewListStore: () => ({}) }));
vi.mock("@/lib/supabase/review", () => ({
  readMyReviewDue: () => rt.trip("reviewDue", () => reviewDue()),
}));
vi.mock("@/lib/practice/review", () => ({ fillReviewList: () => fill() }));
vi.mock("next/server", () => ({ after: (task: () => unknown) => scheduled.push(task) }));
vi.mock("@/app/sign-in/actions", () => ({ resendConfirmation: vi.fn() }));
vi.mock("@/app/learn/actions", () => ({ joinClassWithCode: vi.fn() }));

vi.mock("@/app/learn/review/actions", () => ({ startReviewAction: vi.fn() }));

const { default: StudentHomePage } = await import("./page");

/** The props the page hands `StudentHome`, from the element it returns. */
function propsOf(page: unknown): Record<string, unknown> {
  const children = (page as { props: { children: unknown[] } }).props.children;
  const home = children.find(
    (child) =>
      typeof child === "object" &&
      child !== null &&
      "props" in child &&
      "joinClass" in (child as { props: object }).props,
  ) as { props: Record<string, unknown> } | undefined;
  if (!home) throw new Error("no StudentHome");
  return home.props;
}

beforeEach(() => {
  rt = roundTrips();
  open = [{ id: ASSIGNMENT }];
  reviewDue = () => ({ due: 2, nextDueAt: null });
  scheduled = [];
  fill.mockClear();
});

describe("the student home's round trips (perf-audit #15)", () => {
  it("reads the attempt counts as soon as the open assignments are in, not after the history", async () => {
    const result = await rt.run(() => StudentHomePage());
    expect(result.ok).toBe(true);
    expect(rt.waveOf("openAssignments")).toBe(2);
    expect(rt.waveOf("attemptProgress")).toBe(3);
    expect(rt.waveOf("history")).toBe(3);
    // auth, then the first reads, then the history and the counts side by side.
    expect(result.waves).toBe(3);
  });

  it("reads the review count once, beside the first reads, adding no round trip (#628)", async () => {
    const result = await rt.run(() => StudentHomePage());
    expect(result.ok).toBe(true);
    expect(rt.log.filter((entry) => entry.name === "reviewDue")).toHaveLength(1);
    expect(rt.waveOf("reviewDue")).toBe(2);
    expect(result.waves).toBe(3);
    if (!result.ok) return;
    expect(propsOf(result.value).review).toEqual({ kind: "due", count: 2 });
  });

  it("draws the card as not loaded when the review read fails, and the rest as ever (#628)", async () => {
    for (const fail of [() => null, () => Promise.reject(new Error("down"))]) {
      rt = roundTrips();
      reviewDue = fail;
      const result = await rt.run(() => StudentHomePage());
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const props = propsOf(result.value);
      expect(props.review).toEqual({ kind: "failed" });
      expect(props.practice).toEqual([]);
      expect(props.classes).toEqual([]);
    }
  });

  it("draws no card when nothing is on the list (#628)", async () => {
    reviewDue = () => ({ due: 0, nextDueAt: null });
    const result = await rt.run(() => StudentHomePage());
    if (!result.ok) throw new Error("the home failed");
    expect(propsOf(result.value).review).toBeNull();
  });

  it("fills the review list after the response, never on the way to it (#627)", async () => {
    const result = await rt.run(() => StudentHomePage());
    expect(result.ok).toBe(true);
    expect(fill).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    await scheduled[0]?.();
    expect(fill).toHaveBeenCalledTimes(1);
  });

  it("still asks for the counts of no assignments when the open list did not load", async () => {
    open = null;
    const result = await rt.run(() => StudentHomePage());
    expect(result.ok).toBe(true);
    expect(rt.log.filter((entry) => entry.name === "attemptProgress")).toHaveLength(1);
  });
});
