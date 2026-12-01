import { describe, expect, it } from "vitest";
import { classTrendCsv, classTrendCsvFilename } from "./trendCsv";
import { TREND_FIXTURE, TREND_FIXTURE_ACTIVITIES } from "./trendFixture";

const lines = (csv: string) => csv.trim().split(/\r?\n/);

describe("classTrendCsv", () => {
  const csv = classTrendCsv(TREND_FIXTURE);
  const rows = lines(csv);

  it("has a header that says what each column is", () => {
    expect(rows[0]).toBe(
      "Group,Name,Activity type,Activity,Date,Students,Answers,Class percent,Few answers",
    );
  });

  it("lists each step at each activity, step 1 first, oldest first", () => {
    const [first] = TREND_FIXTURE_ACTIVITIES;
    expect(rows[1]).toBe(
      `Clinical judgment step,Step 1: Recognize Cues,Live session,${first.title},2026-10-06,22,44,62,No`,
    );
    const stepRows = rows.filter((row) => row.startsWith("Clinical judgment step,Step 1:"));
    expect(stepRows).toHaveLength(4);
    expect(stepRows[2]).toContain("Assignment,Week 6: Fluid and electrolytes,2026-10-19");
  });

  it("says which figures are from few answers", () => {
    const few = rows.filter((row) => row.endsWith(",Yes"));
    expect(few).toHaveLength(1);
    expect(few[0]).toContain("Step 6: Evaluate Outcomes");
  });

  it("ends with the whole term per client needs category, never covered included", () => {
    const term = rows.filter((row) => row.includes(",Whole term,"));
    expect(term).toHaveLength(9);
    expect(term[0]).toBe("Client needs category,Management of Care,,Whole term,,22,64,71,No");
    expect(term).toContain("Client needs category,Basic Care and Comfort,,Whole term,,0,0,,");
    expect(term.at(-1)).toBe("Client needs category,No category,,Whole term,,22,8,68,No");
  });

  it("names the file after the class and the day", () => {
    expect(classTrendCsvFilename("NUR 310", new Date("2026-10-27T15:00:00Z"))).toBe(
      "nur-310-over-time-2026-10-27.csv",
    );
  });
});
