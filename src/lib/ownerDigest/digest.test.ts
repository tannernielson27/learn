import { describe, expect, it } from "vitest";
import { buildDigest, digestDay, type DigestRow } from "./digest";

function row(section: string, values: Partial<DigestRow> = {}): DigestRow {
  return { section, profileId: null, label: null, detail: null, at: null, total: null, ...values };
}

describe("buildDigest", () => {
  it("is null on a day with nothing to report, even with sends", () => {
    expect(buildDigest([row("sends", { total: 40 })])).toBeNull();
    expect(buildDigest([])).toBeNull();
  });

  it("sorts the rows into sections", () => {
    const content = buildDigest([
      row("sign_up", { label: " Ada Lovelace " }),
      row("sign_up", { label: null }),
      row("bounce", { label: "typo@school.edu", detail: "bounced" }),
      row("bounce", { label: null, detail: "complained" }),
      row("access_ending", { label: "Ward 4", detail: "beta", at: "2026-12-10T00:00:00Z" }),
      row("access_ending", { label: null, detail: null }),
      row("sends", { total: 12.7 }),
      row("something_new"),
    ]);
    expect(content).toEqual({
      signUps: ["Ada Lovelace", "An account with no address"],
      bounces: [
        { label: "typo@school.edu", kind: "bounced" },
        { label: null, kind: "complained" },
      ],
      accessEnding: [
        { workspace: "Ward 4", kind: "beta", endsAt: "2026-12-10T00:00:00Z" },
        { workspace: "A workspace", kind: "", endsAt: null },
      ],
      sends: 12,
    });
  });

  it("counts a missing or negative send total as none", () => {
    expect(buildDigest([row("sign_up", { label: "A" }), row("sends")])?.sends).toBe(0);
    expect(buildDigest([row("sign_up", { label: "A" }), row("sends", { total: -3 })])?.sends).toBe(
      0,
    );
  });
});

describe("digestDay", () => {
  it("is the UTC day", () => {
    expect(digestDay(new Date("2026-12-03T23:30:00-07:00"))).toBe("2026-12-04");
  });
});
