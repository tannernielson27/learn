import { describe, expect, it } from "vitest";
import { nextReviewDay, reviewCard, reviewDueLine, reviewWaitingLine } from "./reviewCard";

const ZONE = "America/Denver";
// Wednesday 2 December 2026, 10:00 in Denver (17:00 UTC).
const NOW = Date.UTC(2026, 11, 2, 17, 0, 0);
const at = (iso: string) => new Date(iso).toISOString();

describe("the Review card's state (#628)", () => {
  it("offers a sitting when something is due", () => {
    expect(reviewCard({ due: 5, nextDueAt: null }, NOW, ZONE)).toEqual({ kind: "due", count: 5 });
    expect(reviewCard({ due: 1, nextDueAt: at("2026-12-05T17:00:00Z") }, NOW, ZONE)).toEqual({
      kind: "due",
      count: 1,
    });
  });

  it("says when the next one comes back when nothing is due but some are waiting", () => {
    expect(reviewCard({ due: 0, nextDueAt: at("2026-12-03T18:00:00Z") }, NOW, ZONE)).toEqual({
      kind: "waiting",
      next: "tomorrow",
    });
  });

  it("is not drawn when the list is empty, or holds only learned questions", () => {
    expect(reviewCard({ due: 0, nextDueAt: null }, NOW, ZONE)).toBeNull();
  });

  it("says it did not load when the read failed", () => {
    expect(reviewCard(null, NOW, ZONE)).toEqual({ kind: "failed" });
  });

  it("words the lines without celebration or counts of days", () => {
    expect(reviewDueLine(1)).toBe("1 question to review today");
    expect(reviewDueLine(5)).toBe("5 questions to review today");
    expect(reviewWaitingLine("Thursday")).toBe("Nothing to review today. Next: Thursday.");
    expect(reviewWaitingLine("later today")).toBe("Nothing to review now. Next: later today.");
  });
});

describe("the next day a question comes back, by the class's calendar", () => {
  it("names later today, tomorrow, a day this week, then a date", () => {
    expect(nextReviewDay(at("2026-12-02T23:00:00Z"), NOW, ZONE)).toBe("later today");
    // 23:30 UTC on the 3rd is still the 3rd in Denver, 16:30.
    expect(nextReviewDay(at("2026-12-03T23:30:00Z"), NOW, ZONE)).toBe("tomorrow");
    // 06:30 UTC on the 3rd is 23:30 on the 2nd in Denver: still today there.
    expect(nextReviewDay(at("2026-12-03T06:30:00Z"), NOW, ZONE)).toBe("later today");
    expect(nextReviewDay(at("2026-12-05T17:00:00Z"), NOW, ZONE)).toBe("Saturday");
    expect(nextReviewDay(at("2026-12-08T17:00:00Z"), NOW, ZONE)).toBe("Tuesday");
    expect(nextReviewDay(at("2026-12-09T17:00:00Z"), NOW, ZONE)).toBe("9 December");
    expect(nextReviewDay(at("2027-01-14T17:00:00Z"), NOW, ZONE)).toBe("14 January");
  });

  it("falls back to UTC for a zone this runtime does not know, and names no day for a bad time", () => {
    expect(nextReviewDay(at("2026-12-03T01:00:00Z"), NOW, "Not/AZone")).toBe("tomorrow");
    expect(nextReviewDay("not a time", NOW, ZONE)).toBeNull();
    expect(reviewCard({ due: 0, nextDueAt: "not a time" }, NOW, ZONE)).toBeNull();
  });
});
