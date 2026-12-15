import { describe, expect, it } from "vitest";
import {
  blockedReason,
  confirmationMatches,
  consequences,
  deleteAfterIfAskedNow,
  deletionDayWords,
  deletionMoment,
  isRequestOutcome,
  needsClose,
  needsSuccessor,
  parseDeletionPreview,
  parseSuccessor,
  type DeletionPreview,
} from "./deletion";

const COLLEAGUE = "0b8f8c3e-1d2a-4c5b-9e6f-7a8b9c0d1e2f";
const AFTER = new Date("2026-12-17T15:30:00Z");

function preview(overrides: Partial<DeletionPreview> = {}): DeletionPreview {
  return {
    role: "instructor",
    workspaceName: "Ward 4",
    sharedWorkspace: false,
    isFounder: true,
    colleagues: [],
    studentCount: 0,
    studentsDepend: false,
    hasSubscription: false,
    platformOwner: false,
    classCount: 0,
    pendingDeleteAfter: null,
    ...overrides,
  };
}

describe("the day an account goes", () => {
  it("is the daily job's first run at or after delete_after", () => {
    expect(deletionMoment(AFTER).toISOString()).toBe("2026-12-18T05:17:00.000Z");
    expect(deletionMoment(new Date("2026-12-17T05:17:00Z")).toISOString()).toBe(
      "2026-12-17T05:17:00.000Z",
    );
    expect(deletionMoment(new Date("2026-12-17T01:00:00Z")).toISOString()).toBe(
      "2026-12-17T05:17:00.000Z",
    );
  });

  it("is 14 days on when asked now", () => {
    expect(deleteAfterIfAskedNow(new Date("2026-12-03T15:30:00Z"))).toEqual(AFTER);
    expect(deleteAfterIfAskedNow().getTime()).toBeGreaterThan(Date.now());
  });

  it("is said as a Mountain-time date", () => {
    // 05:17 UTC on the 18th is 22:17 MST on the 17th.
    expect(deletionDayWords(AFTER)).toBe("17 December 2026");
  });
});

describe("parseDeletionPreview", () => {
  it("reads the preview row", () => {
    const parsed = parseDeletionPreview({
      role: "instructor",
      workspace_name: "Ward 4",
      shared_workspace: false,
      is_founder: true,
      colleagues: [{ id: COLLEAGUE, name: " Ada " }, { id: "nope", name: "x" }, null],
      student_count: 3,
      students_depend: true,
      has_subscription: false,
      platform_owner: false,
      class_count: 0,
      pending_delete_after: "2026-12-17T15:30:00+00:00",
    });
    expect(parsed).toEqual(
      preview({
        colleagues: [{ id: COLLEAGUE, name: "Ada" }],
        studentCount: 3,
        studentsDepend: true,
        pendingDeleteAfter: AFTER,
      }),
    );
  });

  it("reads a sparse or strange row safely", () => {
    expect(parseDeletionPreview(null)).toBeNull();
    expect(parseDeletionPreview("x")).toBeNull();
    expect(
      parseDeletionPreview({ role: "owner", colleagues: "x", pending_delete_after: "never" }),
    ).toEqual({
      role: null,
      workspaceName: null,
      sharedWorkspace: false,
      isFounder: false,
      colleagues: [],
      studentCount: 0,
      studentsDepend: false,
      hasSubscription: false,
      platformOwner: false,
      classCount: 0,
      pendingDeleteAfter: null,
    });
  });
});

describe("the rules the form follows", () => {
  it("asks a founder with colleagues to choose one", () => {
    expect(needsSuccessor(preview({ colleagues: [{ id: COLLEAGUE, name: "Ada" }] }))).toBe(true);
    expect(
      needsSuccessor(preview({ isFounder: false, colleagues: [{ id: COLLEAGUE, name: null }] })),
    ).toBe(false);
    expect(needsSuccessor(preview())).toBe(false);
    expect(needsSuccessor(preview({ role: "student" }))).toBe(false);
  });

  it("asks the last teacher of a workspace students depend on to agree it closes", () => {
    expect(needsClose(preview({ studentsDepend: true }))).toBe(true);
    expect(needsClose(preview())).toBe(false);
    expect(needsClose(preview({ studentsDepend: true, sharedWorkspace: true }))).toBe(false);
    expect(
      needsClose(preview({ studentsDepend: true, colleagues: [{ id: COLLEAGUE, name: null }] })),
    ).toBe(false);
  });

  it("offers no form to an owner or to someone with a subscription", () => {
    expect(blockedReason(preview({ platformOwner: true }))).toMatch(/runs LeaRN/);
    expect(blockedReason(preview({ hasSubscription: true }))).toMatch(/Cancel it in Billing/);
    expect(blockedReason(preview())).toBeNull();
  });

  it("knows the outcomes", () => {
    expect(isRequestOutcome("needs_close")).toBe(true);
    expect(isRequestOutcome("deleted")).toBe(false);
    expect(isRequestOutcome(3)).toBe(false);
  });

  it("matches the typed address however it is cased or spaced", () => {
    expect(confirmationMatches("  Sam@Example.test ", "sam@example.test")).toBe(true);
    expect(confirmationMatches("sam@example.tes", "sam@example.test")).toBe(false);
    expect(confirmationMatches(null, "sam@example.test")).toBe(false);
    expect(confirmationMatches("", "")).toBe(false);
  });

  it("reads a successor only when it is an id", () => {
    expect(parseSuccessor(` ${COLLEAGUE.toUpperCase()} `)).toBe(COLLEAGUE);
    expect(parseSuccessor("Ada")).toBeNull();
    expect(parseSuccessor(null)).toBeNull();
  });
});

describe("consequences", () => {
  const all = (p: DeletionPreview) => consequences(p, AFTER).join(" ");

  it("tells everyone the date, the lock and the emails", () => {
    const text = all(preview({ role: null }));
    expect(text).toMatch(/locked now and deleted on 17 December 2026/);
    expect(text).toMatch(/cancel/);
    expect(text).toMatch(/about 2 days before/);
    expect(text).toMatch(/scrambled form of your address/);
  });

  it("tells a founder with colleagues that the chosen one takes over", () => {
    const text = all(preview({ colleagues: [{ id: COLLEAGUE, name: "Ada" }] }));
    expect(text).toMatch(/stay in "Ward 4" for the other teachers/);
    expect(text).toMatch(/colleague you choose below takes over "Ward 4"/);
    expect(
      all(preview({ isFounder: false, colleagues: [{ id: COLLEAGUE, name: "Ada" }] })),
    ).not.toMatch(/takes over/);
  });

  it("tells the last teacher their workspace closes, with its students", () => {
    expect(all(preview({ studentsDepend: true, studentCount: 1 }))).toMatch(
      /only teacher in "Ward 4", so it closes: .*1 student leaves its classes.*invite a colleague/,
    );
    expect(all(preview({ studentsDepend: true, studentCount: 3 }))).toMatch(/3 students leave/);
    expect(all(preview({ workspaceName: null }))).toMatch(
      /only teacher in your workspace, so it closes and is deleted 30 days later/,
    );
    expect(all(preview({ sharedWorkspace: true }))).toMatch(/What you made stays in/);
  });

  it("tells a student about classes and answers", () => {
    expect(all(preview({ role: "student", classCount: 2 }))).toMatch(/leave your 2 classes/);
    expect(all(preview({ role: "student", classCount: 1 }))).toMatch(/leave your 1 class\./);
    expect(all(preview({ role: "student" }))).toMatch(/in no class/);
    expect(all(preview({ role: "student" }))).toMatch(/shown as "Deleted student"/);
  });

  it("uses the glossary's words and no emoji", () => {
    for (const p of [preview({ studentsDepend: true }), preview({ role: "student" })]) {
      const text = all(p);
      expect(text).not.toMatch(/instructor|organi[sz]ation|\borg\b|item bank/i);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});
