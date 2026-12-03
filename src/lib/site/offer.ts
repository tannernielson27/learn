/**
 * The subscriptions' facts as the public pages say them (#563, #667, ADR 0020): /pricing, its
 * metadata and sign-up. One place, so a price or a teacher limit is never written twice by hand.
 * The landing page names no price (#670).
 *
 * Owner decisions of 2026-12-02: Individual is one teacher, Team up to 5; annual comes first and
 * shows what it saves; both start with the free trial billing already runs. A nursing program's
 * price is agreed with us and never appears on the site, and the semester pass is sold only by
 * hand: neither has an amount here. The amounts are US cents, the same numbers as the Stripe
 * catalog (scripts/stripe-catalog-lib.mjs), and the tests hold the two lists together.
 *
 * The terms of service state the same facts in their own approved words and are not built from
 * this module, so a change to the offer cannot change the terms without a new date. The site's
 * tests check that the terms still agree with it.
 */
import { BILLING_TRIAL_DAYS } from "@/lib/billing/billingCopy";
import type { Plan } from "@/lib/billing/stripeConfig";

/** The two ways to pay on the site, annual first (owner, 2026-12-02). No semester pass. */
export const OFFER_CADENCES = ["year", "month"] as const;
export type OfferCadence = (typeof OFFER_CADENCES)[number];

export interface OfferTier {
  id: Plan;
  /** The card's heading: "Individual", "Team". */
  name: string;
  /** The most teachers its workspace holds. */
  teachers: number;
  /** "1 teacher", "Up to 5 teachers". */
  teacherLine: string;
  /** What the card says it is for, in one sentence. */
  summary: string;
  /** US cents, as the Stripe catalog charges them. */
  amounts: Readonly<Record<OfferCadence, number>>;
}

export const OFFER_TIERS: readonly OfferTier[] = [
  {
    id: "individual",
    name: "Individual",
    teachers: 1,
    teacherLine: "1 teacher",
    summary: "For one teacher with their own quizzes, classes and results.",
    amounts: { year: 12900, month: 1499 },
  },
  {
    id: "team",
    name: "Team",
    teachers: 5,
    teacherLine: "Up to 5 teachers",
    summary: "For teachers who share quizzes, classes and results in one workspace.",
    amounts: { year: 39900, month: 3999 },
  },
];

export function offerTier(id: Plan): OfferTier {
  const tier = OFFER_TIERS.find((candidate) => candidate.id === id);
  if (!tier) throw new Error(`no public offer for "${id}"`);
  return tier;
}

/** "$129" for whole dollars, "$14.99" otherwise. */
export function formatAmount(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

/** What a year paid at once saves over twelve monthly payments, in cents. */
export function annualSaving(tier: OfferTier): number {
  return tier.amounts.month * 12 - tier.amounts.year;
}

/** "a year", "a month": the line beside an amount. */
export const OFFER_PER: Readonly<Record<OfferCadence, string>> = {
  year: "a year",
  month: "a month",
};

/** 7. */
export const OFFER_TRIAL_DAYS = BILLING_TRIAL_DAYS;

/** "7-day free trial" (glossary: Free trial). */
export const OFFER_TRIAL = `${OFFER_TRIAL_DAYS}-day free trial`;

/** A nursing program's own trial, arranged with us rather than at checkout. */
export const OFFER_PROGRAM_TRIAL_DAYS = 30;

/** "Free for students". */
export const OFFER_STUDENTS_FREE = "Free for students";

/** The one line beside a free trial button: what happens next. */
export const OFFER_TRIAL_TERMS =
  "You enter a card at checkout, and the subscription starts on its own when the trial ends " +
  "unless you cancel first.";

const LOWEST_MONTHLY = formatAmount(Math.min(...OFFER_TIERS.map((tier) => tier.amounts.month)));

/** Sign-up's line for a teacher: "7-day free trial, then from $14.99 a month. Free for students." */
export const OFFER_SUMMARY = `${OFFER_TRIAL}, then from ${LOWEST_MONTHLY} a month. ${OFFER_STUDENTS_FREE}.`;

function described(tier: OfferTier): string {
  const who = tier.teachers === 1 ? "one teacher" : `up to ${tier.teachers} teachers`;
  const prices = OFFER_CADENCES.map(
    (cadence) => `${formatAmount(tier.amounts[cadence])} ${OFFER_PER[cadence]}`,
  ).join(" or ");
  return `${tier.name}, for ${who}: ${prices}.`;
}

/** /pricing's meta description. */
export const OFFER_DESCRIPTION =
  `${OFFER_TIERS.map(described).join(" ")} Both start with a ${OFFER_TRIAL}. ` +
  `${OFFER_STUDENTS_FREE}.`;
