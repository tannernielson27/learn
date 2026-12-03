/**
 * The plans the Billing section sells through Checkout (#661, ADR 0020): Individual for one
 * teacher and Team for up to five, each paid monthly or yearly, with the same 7-day free trial.
 * Semester passes are sold only with a code (#663) and a Program never through the app, so
 * neither is a choice here.
 *
 * Pure: no React, no Next, no Supabase, no Stripe. The caps repeat `private.billing_prices`
 * (migration 20261203000100_plans.sql) so Checkout can refuse a plan too small for the workspace
 * before Stripe is asked anything; the database still decides who may join.
 */
import { z } from "zod";
import { PLANS, type Plan } from "./stripeConfig";

/** The most teachers each plan holds, as `private.billing_prices.teacher_cap` says. */
export const PLAN_TEACHER_CAPS: Readonly<Record<Plan, number>> = Object.freeze({
  individual: 1,
  team: 5,
});

/** What Checkout offers, yearly first (owner decision, ADR 0020). Never `semester`. */
export const CHECKOUT_CADENCES = ["year", "month"] as const;
export type CheckoutCadence = (typeof CHECKOUT_CADENCES)[number];

export interface CheckoutChoice {
  plan: Plan;
  cadence: CheckoutCadence;
}

/**
 * Each price in cents, as `scripts/stripe-catalog-lib.mjs` makes it. Only for the words on the
 * page: Checkout charges what Stripe's price says.
 */
export const PLAN_PRICE_CENTS: Readonly<Record<Plan, Readonly<Record<CheckoutCadence, number>>>> =
  Object.freeze({
    individual: Object.freeze({ month: 1499, year: 12900 }),
    team: Object.freeze({ month: 3999, year: 39900 }),
  });

/** What a year costs less, paid yearly rather than twelve times monthly. */
export function annualSavingCents(plan: Plan): number {
  const price = PLAN_PRICE_CENTS[plan];
  return price.month * 12 - price.year;
}

/** True when the workspace's teachers and pending invitations are more than the plan holds. */
export function overPlanCap(plan: Plan, teachers: number): boolean {
  return teachers > PLAN_TEACHER_CAPS[plan];
}

const CHOICE = z.object({
  plan: z.enum(PLANS),
  cadence: z.enum(CHECKOUT_CADENCES),
});

/** The plan and cadence a press sends, or null for anything else (a semester included). */
export function parseCheckoutChoice(form: FormData): CheckoutChoice | null {
  const parsed = CHOICE.safeParse({ plan: form.get("plan"), cadence: form.get("cadence") });
  return parsed.success ? parsed.data : null;
}
