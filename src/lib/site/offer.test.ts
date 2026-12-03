import { describe, expect, it } from "vitest";
import { BILLING_PRICE, BILLING_TRIAL_DAYS } from "@/lib/billing/billingCopy";
import { PRICE_LOOKUP_KEYS } from "@/lib/billing/stripeConfig";
import {
  OFFER_CADENCES,
  OFFER_DESCRIPTION,
  OFFER_PROGRAM_TRIAL_DAYS,
  OFFER_SUMMARY,
  OFFER_TIERS,
  OFFER_TRIAL,
  OFFER_TRIAL_DAYS,
  OFFER_TRIAL_TERMS,
  annualSaving,
  formatAmount,
  offerTier,
} from "./offer";

describe("the public offer (#563, #667, ADR 0020)", () => {
  it("has two subscriptions with a price on the site, Individual then Team", () => {
    expect(OFFER_TIERS.map((tier) => [tier.id, tier.name, tier.teachers])).toEqual([
      ["individual", "Individual", 1],
      ["team", "Team", 5],
    ]);
    expect(offerTier("individual").teacherLine).toBe("1 teacher");
    expect(offerTier("team").teacherLine).toBe("Up to 5 teachers");
  });

  it("puts the annual price first", () => {
    expect(OFFER_CADENCES).toEqual(["year", "month"]);
  });

  it("holds the owner's amounts of 2026-12-02", () => {
    const individual = offerTier("individual");
    const team = offerTier("team");
    expect(formatAmount(individual.amounts.month)).toBe("$14.99");
    expect(formatAmount(individual.amounts.year)).toBe("$129");
    expect(formatAmount(team.amounts.month)).toBe("$39.99");
    expect(formatAmount(team.amounts.year)).toBe("$399");
  });

  it("works out what paying for a year saves over twelve months", () => {
    expect(formatAmount(annualSaving(offerTier("individual")))).toBe("$50.88");
    expect(formatAmount(annualSaving(offerTier("team")))).toBe("$80.88");
  });

  it("formats whole dollars without cents and anything else with them", () => {
    expect(formatAmount(12900)).toBe("$129");
    expect(formatAmount(1499)).toBe("$14.99");
    expect(formatAmount(5)).toBe("$0.05");
  });

  it("reads the trial length from billing, and gives a program its own longer one", () => {
    expect(OFFER_TRIAL_DAYS).toBe(BILLING_TRIAL_DAYS);
    expect(OFFER_TRIAL).toBe("7-day free trial");
    expect(OFFER_PROGRAM_TRIAL_DAYS).toBe(30);
    expect(OFFER_TRIAL_TERMS).toMatch(/card at checkout.*trial ends unless you cancel/);
  });

  it("says the offer in the glossary's words, with no semester pass and no program price", () => {
    expect(OFFER_SUMMARY).toBe("7-day free trial, then from $14.99 a month. Free for students.");
    expect(OFFER_DESCRIPTION).toBe(
      "Individual, for one teacher: $129 a year or $14.99 a month. Team, for up to 5 teachers: " +
        "$399 a year or $39.99 a month. Both start with a 7-day free trial. Free for students.",
    );
    for (const line of [OFFER_SUMMARY, OFFER_DESCRIPTION]) {
      expect(line).not.toMatch(/semester|\bplans?\b/i);
    }
  });

  it("agrees with the price the Billing section of the workspace page still names", () => {
    expect(BILLING_PRICE).toBe(`${formatAmount(offerTier("team").amounts.month)} a month`);
  });
});

// The page's prices and what checkout charges are kept in two places: tie them together, so a
// change to one without the other fails here, not on a customer's card statement.
describe("the offer and the Stripe catalog", () => {
  it.each(OFFER_TIERS.flatMap((tier) => OFFER_CADENCES.map((cadence) => [tier.id, cadence])))(
    "shows the catalog's amount for %s, billed every %s",
    async (plan, cadence) => {
      const { CATALOG_PRICES } = await import("../../../scripts/stripe-catalog-lib.mjs");
      const tier = offerTier(plan as "individual" | "team");
      const key = PRICE_LOOKUP_KEYS[tier.id][cadence as "year" | "month"];
      const price = CATALOG_PRICES.find((candidate) => candidate.lookupKey === key);
      expect(price).toMatchObject({ product: tier.id, interval: cadence, currency: "usd" });
      expect(tier.amounts[cadence as "year" | "month"]).toBe(price?.unitAmount);
    },
  );
});

describe("offerTier", () => {
  it("refuses a subscription the site has no price for", () => {
    expect(() => offerTier("program" as "team")).toThrow(/no public offer/);
  });
});
