import { describe, expect, it } from "vitest";
import {
  CHECKOUT_CADENCES,
  PLAN_PRICE_CENTS,
  PLAN_TEACHER_CAPS,
  annualSavingCents,
  overPlanCap,
  parseCheckoutChoice,
} from "./plans";

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.append(key, value);
  return data;
}

describe("the plans Checkout sells (ADR 0020)", () => {
  it("caps Individual at 1 teacher and Team at 5", () => {
    expect(PLAN_TEACHER_CAPS).toEqual({ individual: 1, team: 5 });
  });

  it("prices each plan monthly and yearly, in cents", () => {
    expect(PLAN_PRICE_CENTS).toEqual({
      individual: { month: 1499, year: 12900 },
      team: { month: 3999, year: 39900 },
    });
  });

  it("saves $50.88 a year on Individual and $80.88 on Team, paid yearly", () => {
    expect(annualSavingCents("individual")).toBe(5088);
    expect(annualSavingCents("team")).toBe(8088);
  });

  it("offers yearly first, then monthly, and never a semester", () => {
    expect(CHECKOUT_CADENCES).toEqual(["year", "month"]);
  });
});

describe("overPlanCap", () => {
  it("is over only when teachers and pending invitations exceed the plan's cap", () => {
    expect(overPlanCap("individual", 1)).toBe(false);
    expect(overPlanCap("individual", 2)).toBe(true);
    expect(overPlanCap("team", 5)).toBe(false);
    expect(overPlanCap("team", 6)).toBe(true);
  });
});

describe("parseCheckoutChoice", () => {
  it.each([
    ["individual", "month"],
    ["individual", "year"],
    ["team", "month"],
    ["team", "year"],
  ] as const)("accepts %s paid each %s", (plan, cadence) => {
    expect(parseCheckoutChoice(form({ plan, cadence }))).toEqual({ plan, cadence });
  });

  it.each([
    [{ plan: "team", cadence: "semester" }],
    [{ plan: "individual", cadence: "semester" }],
    [{ plan: "program", cadence: "year" }],
    [{ plan: "team", cadence: "week" }],
    [{ plan: "team" }],
    [{ cadence: "year" }],
    [{}],
    [{ plan: "TEAM", cadence: "YEAR" }],
  ])("refuses %j", (entries) => {
    expect(parseCheckoutChoice(form(entries as Record<string, string>))).toBeNull();
  });

  it("refuses a file in place of a value", () => {
    const data = new FormData();
    data.append("plan", new Blob(["team"]), "plan.txt");
    data.append("cadence", "year");
    expect(parseCheckoutChoice(data)).toBeNull();
  });
});
