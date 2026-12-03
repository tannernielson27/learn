/**
 * Which plan changes the Billing section makes itself (#662, ADR 0020, owner decisions
 * 2026-12-02). Pure: no React, no Next, no Supabase, no Stripe.
 *
 * In the app, upgrades only: Individual to Team at the same cadence, monthly to annual on the same
 * plan, and Individual monthly to Team annual. A smaller plan or monthly billing is the owner's
 * step in Stripe, after an email to support; the Customer Portal does not switch plans.
 *
 * Proration: onto an annual price the change is invoiced at once (`always_invoice`), so a year's
 * difference is paid now rather than at a renewal up to a year away; Individual monthly to Team
 * monthly adds the difference to the next monthly invoice (`create_prorations`). A trial keeps its
 * end date: nothing here touches `trial_end`.
 */
import type { WorkspaceAccess } from "./access";
import type { CheckoutChoice } from "./plans";
import { PRICE_LOOKUP_KEYS, type Plan } from "./stripeConfig";
import type { SubscriptionStatus } from "./sync";

/** What the decision needs of the workspace's subscription, as Stripe has it now. */
export interface LiveSubscription {
  status: SubscriptionStatus;
  /** True once cancelled for the end of the period (or the trial). */
  cancelAtPeriodEnd: boolean;
  /** The lookup key of its one price, or null for a price without one. */
  lookupKey: string | null;
}

export type ProrationBehavior = "always_invoice" | "create_prorations";

/** Why a plan change is not made here: one sentence each in `billingCopy.ts`. */
export type PlanChangeRefusal =
  | "no_subscription"
  | "payment_failed"
  | "not_renewing"
  | "unknown_price"
  | "same_plan"
  | "smaller_plan"
  | "to_monthly";

export type PlanChangeDecision =
  { ok: true; proration: ProrationBehavior } | { ok: false; reason: PlanChangeRefusal };

const PLAN_SIZE: Readonly<Record<Plan, number>> = { individual: 1, team: 2 };

/** The plan and cadence of a monthly or annual lookup key, or null (semester, unknown, none). */
export function choiceOfLookupKey(lookupKey: string | null): CheckoutChoice | null {
  for (const plan of ["individual", "team"] as const) {
    for (const cadence of ["month", "year"] as const) {
      if (PRICE_LOOKUP_KEYS[plan][cadence] === lookupKey) return { plan, cadence };
    }
  }
  return null;
}

/** Whether moving from `current` to `target` is a change the app makes, and how it prorates. */
function decideBetween(current: CheckoutChoice, target: CheckoutChoice): PlanChangeDecision {
  if (current.plan === target.plan && current.cadence === target.cadence) {
    return { ok: false, reason: "same_plan" };
  }
  if (PLAN_SIZE[target.plan] < PLAN_SIZE[current.plan]) {
    return { ok: false, reason: "smaller_plan" };
  }
  if (current.cadence === "year" && target.cadence === "month") {
    return { ok: false, reason: "to_monthly" };
  }
  return {
    ok: true,
    proration: target.cadence === "year" ? "always_invoice" : "create_prorations",
  };
}

/**
 * The decision for one press. The subscription first: there must be one, trialing or active,
 * paid up and renewing, on a monthly or annual price this code knows. Then the plans.
 */
export function decidePlanChange(
  subscription: LiveSubscription | null,
  target: CheckoutChoice,
): PlanChangeDecision {
  if (!subscription) return { ok: false, reason: "no_subscription" };
  if (subscription.status === "past_due") return { ok: false, reason: "payment_failed" };
  if (subscription.status !== "trialing" && subscription.status !== "active") {
    return { ok: false, reason: "no_subscription" };
  }
  if (subscription.cancelAtPeriodEnd) return { ok: false, reason: "not_renewing" };
  const current = choiceOfLookupKey(subscription.lookupKey);
  if (!current) return { ok: false, reason: "unknown_price" };
  return decideBetween(current, target);
}

const TARGETS: readonly CheckoutChoice[] = [
  { plan: "team", cadence: "month" },
  { plan: "individual", cadence: "year" },
  { plan: "team", cadence: "year" },
];

/** The upgrades the Billing section offers from a plan and cadence, smallest step first. */
export function upgradeOptions(current: CheckoutChoice): CheckoutChoice[] {
  return TARGETS.filter((target) => decideBetween(current, target).ok);
}

/**
 * What stands in place of the invitation form (#662), from `workspace_access()`'s plan and cap and
 * the workspace's teachers plus pending invitations (the count Checkout uses, #661):
 * - `individual`: the Individual plan holds its one teacher. `upgrade` when the person who started
 *   the workspace can switch to Team here (a trial or subscription that renews);
 * - `team_full`: a Team at its cap, which points to a Program;
 * - `open`: the form, for everything else. `create_org_invite` still decides.
 */
export type InviteLimit =
  | { kind: "open" }
  /** `canManage`: the viewer started the workspace; a colleague is told who to ask. */
  | { kind: "individual"; upgrade: boolean; canManage: boolean }
  | { kind: "team_full"; cap: number };

export function inviteLimit(access: WorkspaceAccess, teachers: number): InviteLimit {
  if (access.plan === "individual") {
    const state = access.state;
    const renews =
      (state.kind === "active" && state.renews) || (state.kind === "trial" && state.convertsToPaid);
    return { kind: "individual", upgrade: access.canManage && renews, canManage: access.canManage };
  }
  if (access.plan === "team" && teachers >= access.teacherCap) {
    return { kind: "team_full", cap: access.teacherCap };
  }
  return { kind: "open" };
}
