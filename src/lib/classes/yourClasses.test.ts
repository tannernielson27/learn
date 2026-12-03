import { describe, expect, it } from "vitest";
import {
  LEAVE_CLASS_DEMO,
  LEAVE_CLASS_FAILED,
  LEAVE_CLASS_WARNING,
  classCountLine,
  leaveClassOutcome,
  yourClassRows,
} from "./yourClasses";

const A = "00000000-0000-4000-8000-0000000000c1";
const B = "00000000-0000-4000-8000-0000000000c2";

function entry(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name,
    joinedAt: "2026-09-23T10:00:00Z",
    timeZone: "America/Denver",
    workspaceName: "Riverside Nursing",
    workspaceNumber: 1,
    ...extra,
  };
}

describe("yourClassRows (#709)", () => {
  it("gives each class its name, its workspace and the day it was joined, in the order given", () => {
    expect(
      yourClassRows([
        entry(B, "NUR 310"),
        entry(A, "NUR 201", { joinedAt: "2026-10-01T00:00:00Z" }),
      ]),
    ).toEqual([
      { id: B, name: "NUR 310", workspaceName: "Riverside Nursing", joined: "Joined Sep 23, 2026" },
      { id: A, name: "NUR 201", workspaceName: "Riverside Nursing", joined: "Joined Oct 1, 2026" },
    ]);
  });

  it("names the workspace even when every class is in one, since the student is choosing what to leave", () => {
    const [row] = yourClassRows([entry(A, "NUR 201")]);
    expect(row?.workspaceName).toBe("Riverside Nursing");
  });

  it("leaves out a workspace the database did not name, and a date it could not read", () => {
    expect(
      yourClassRows([entry(A, "NUR 201", { workspaceName: "  ", joinedAt: "not a date" })]),
    ).toEqual([{ id: A, name: "NUR 201", workspaceName: null, joined: null }]);
    expect(yourClassRows([entry(A, "NUR 201", { workspaceName: null })])[0]?.workspaceName).toBe(
      null,
    );
  });

  it("is empty for no classes", () => {
    expect(yourClassRows([])).toEqual([]);
  });
});

describe("classCountLine", () => {
  it("counts classes in plain words", () => {
    expect(classCountLine(0)).toBe("You are not in a class yet.");
    expect(classCountLine(1)).toBe("You are in 1 class.");
    expect(classCountLine(3)).toBe("You are in 3 classes.");
  });
});

describe("the confirm step's words", () => {
  it("says what leaving stops, what it keeps and how to come back, in the glossary's words", () => {
    expect(LEAVE_CLASS_WARNING).toContain("assignments and live sessions");
    expect(LEAVE_CLASS_WARNING).toContain("Your past answers stay with the class");
    expect(LEAVE_CLASS_WARNING).toContain("your teacher keeps their records");
    // A class is joined with its class code; a join code is a live session's (docs/glossary.md).
    expect(LEAVE_CLASS_WARNING).toContain("class code");
    expect(LEAVE_CLASS_WARNING).not.toContain("join code");
  });

  it("tells the demo account in one line that it cannot leave", () => {
    expect(LEAVE_CLASS_DEMO).toBe("The demo account is shared, so it cannot leave its classes.");
  });
});

describe("leaveClassOutcome", () => {
  it("counts leaving, and finding nothing left to leave, as done", () => {
    expect(leaveClassOutcome("left")).toEqual({ ok: true });
    // A second tap, or a teacher who removed them first: either way they are not in the class.
    expect(leaveClassOutcome("not_member")).toEqual({ ok: true });
  });

  it("says plainly when it did not work", () => {
    expect(leaveClassOutcome("unavailable")).toEqual({ ok: false, message: LEAVE_CLASS_FAILED });
  });
});
