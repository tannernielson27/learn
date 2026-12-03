import { describe, expect, it } from "vitest";
import type { WorkspaceAccess } from "./access";
import type { CheckoutChoice } from "./plans";
import {
  choiceOfLookupKey,
  decidePlanChange,
  inviteLimit,
  upgradeOptions,
  type LiveSubscription,
  type PlanChangeDecision,
} from "./planChange";
import { PRICE_LOOKUP_KEYS } from "./stripeConfig";

const IM: CheckoutChoice = { plan: "individual", cadence: "month" };
const IY: CheckoutChoice = { plan: "individual", cadence: "year" };
const TM: CheckoutChoice = { plan: "team", cadence: "month" };
const TY: CheckoutChoice = { plan: "team", cadence: "year" };

const key = (choice: CheckoutChoice) => PRICE_LOOKUP_KEYS[choice.plan][choice.cadence];
const live = (current: CheckoutChoice, overrides: Partial<LiveSubscription> = {}) => ({
  status: "active" as const,
  cancelAtPeriodEnd: false,
  lookupKey: key(current),
  ...overrides,
});

describe("choiceOfLookupKey", () => {
  it.each([
    ["learn_individual_monthly_v1", IM],
    ["learn_individual_annual_v1", IY],
    ["learn_monthly_v1", TM],
    ["learn_team_annual_v1", TY],
  ])("reads %s", (lookupKey, choice) => {
    expect(choiceOfLookupKey(lookupKey)).toEqual(choice);
  });

  it.each(["learn_individual_semester_v1", "learn_team_semester_v1", "learn_monthly_v2", "", null])(
    "is null for %j: a semester pass or a price it does not know",
    (lookupKey) => {
      expect(choiceOfLookupKey(lookupKey)).toBeNull();
    },
  );
});

describe("decidePlanChange: every pair of current and target", () => {
  const cases: [string, CheckoutChoice, CheckoutChoice, PlanChangeDecision][] = [
    // Upgrades (ADR 0020): Individual -> Team at the same cadence, monthly -> annual on the same
    // plan, and Individual monthly -> Team annual. Moving onto an annual price invoices now.
    ["IM -> TM", IM, TM, { ok: true, proration: "create_prorations" }],
    ["IM -> IY", IM, IY, { ok: true, proration: "always_invoice" }],
    ["IM -> TY", IM, TY, { ok: true, proration: "always_invoice" }],
    ["IY -> TY", IY, TY, { ok: true, proration: "always_invoice" }],
    ["TM -> TY", TM, TY, { ok: true, proration: "always_invoice" }],
    // Already there.
    ["IM -> IM", IM, IM, { ok: false, reason: "same_plan" }],
    ["IY -> IY", IY, IY, { ok: false, reason: "same_plan" }],
    ["TM -> TM", TM, TM, { ok: false, reason: "same_plan" }],
    ["TY -> TY", TY, TY, { ok: false, reason: "same_plan" }],
    // A smaller plan, whatever the cadence: the owner does it in Stripe.
    ["TM -> IM", TM, IM, { ok: false, reason: "smaller_plan" }],
    ["TM -> IY", TM, IY, { ok: false, reason: "smaller_plan" }],
    ["TY -> IY", TY, IY, { ok: false, reason: "smaller_plan" }],
    ["TY -> IM", TY, IM, { ok: false, reason: "smaller_plan" }],
    // Annual to monthly, even onto a bigger plan.
    ["IY -> IM", IY, IM, { ok: false, reason: "to_monthly" }],
    ["TY -> TM", TY, TM, { ok: false, reason: "to_monthly" }],
    ["IY -> TM", IY, TM, { ok: false, reason: "to_monthly" }],
  ];

  it.each(cases)("%s", (_name, current, target, decision) => {
    expect(decidePlanChange(live(current), target)).toEqual(decision);
  });

  it("covers all sixteen pairs", () => {
    expect(new Set(cases.map(([name]) => name)).size).toBe(16);
  });
});

describe("decidePlanChange: the subscription", () => {
  it("allows an upgrade during the free trial, with the same proration", () => {
    expect(decidePlanChange(live(IM, { status: "trialing" }), TY)).toEqual({
      ok: true,
      proration: "always_invoice",
    });
    expect(decidePlanChange(live(IM, { status: "trialing" }), TM)).toEqual({
      ok: true,
      proration: "create_prorations",
    });
  });

  it("refuses a subscription set to end, trial or not", () => {
    for (const status of ["active", "trialing"] as const) {
      expect(decidePlanChange(live(IM, { status, cancelAtPeriodEnd: true }), TM)).toEqual({
        ok: false,
        reason: "not_renewing",
      });
    }
  });

  it("refuses a failed payment before anything else about the plan", () => {
    expect(decidePlanChange(live(IM, { status: "past_due" }), TM)).toEqual({
      ok: false,
      reason: "payment_failed",
    });
  });

  it.each(["canceled", "incomplete", "incomplete_expired", "unpaid", "paused"] as const)(
    "refuses a %s subscription as no subscription",
    (status) => {
      expect(decidePlanChange(live(IM, { status }), TM)).toEqual({
        ok: false,
        reason: "no_subscription",
      });
    },
  );

  it("refuses no subscription at all", () => {
    expect(decidePlanChange(null, TM)).toEqual({ ok: false, reason: "no_subscription" });
  });

  it("refuses a price it does not know, or a semester one", () => {
    for (const lookupKey of [null, "learn_monthly_v2", "learn_team_semester_v1"]) {
      expect(decidePlanChange({ ...live(IM), lookupKey }, TM)).toEqual({
        ok: false,
        reason: "unknown_price",
      });
    }
  });
});

describe("upgradeOptions", () => {
  it.each([
    [IM, [TM, IY, TY]],
    [IY, [TY]],
    [TM, [TY]],
    [TY, []],
  ])("from %j offers %j", (current, options) => {
    expect(upgradeOptions(current)).toEqual(options);
  });
});

describe("inviteLimit", () => {
  const access = (overrides: Partial<WorkspaceAccess> = {}): WorkspaceAccess => ({
    hasAccess: true,
    canManage: true,
    plan: "team",
    teacherCap: 5,
    state: { kind: "active", periodEndsAt: null, renews: true },
    ...overrides,
  });

  it("leaves the form open for Team under its cap, and for every other plan", () => {
    expect(inviteLimit(access(), 4)).toEqual({ kind: "open" });
    expect(inviteLimit(access({ plan: "program", teacherCap: 15 }), 15)).toEqual({ kind: "open" });
    expect(inviteLimit(access({ plan: "legacy", teacherCap: 10 }), 3)).toEqual({ kind: "open" });
    expect(inviteLimit(access({ plan: null, teacherCap: 10 }), 1)).toEqual({ kind: "open" });
  });

  it("says Team is full at its cap, counting pending invitations", () => {
    expect(inviteLimit(access(), 5)).toEqual({ kind: "team_full", cap: 5 });
    expect(inviteLimit(access(), 6)).toEqual({ kind: "team_full", cap: 5 });
  });

  it("offers the founder of a renewing Individual subscription the switch to Team", () => {
    const individual = { plan: "individual" as const, teacherCap: 1 };
    expect(inviteLimit(access(individual), 1)).toEqual({
      kind: "individual",
      upgrade: true,
      canManage: true,
    });
    expect(
      inviteLimit(
        access({ ...individual, state: { kind: "trial", endsAt: null, convertsToPaid: true } }),
        1,
      ),
    ).toEqual({ kind: "individual", upgrade: true, canManage: true });
  });

  it("offers no switch to a colleague, a semester pass, or a subscription that will end", () => {
    const individual = { plan: "individual" as const, teacherCap: 1 };
    for (const overrides of [
      { canManage: false },
      { state: { kind: "semester" as const, endsAt: null, teacherCap: 1 } },
      { state: { kind: "active" as const, periodEndsAt: null, renews: false } },
      { state: { kind: "trial" as const, endsAt: null, convertsToPaid: false } },
      { state: { kind: "payment_failed" as const, periodEndsAt: null } },
    ]) {
      expect(inviteLimit(access({ ...individual, ...overrides }), 1)).toEqual({
        kind: "individual",
        upgrade: false,
        canManage: overrides.canManage ?? true,
      });
    }
  });
});
