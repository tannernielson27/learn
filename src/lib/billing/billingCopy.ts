/**
 * What the Billing section of the workspace page says (#519, #661, docs/glossary.md
 * "Subscription", "Free trial", "Billing", "Plan", "Individual", "Team", "Program"), and which one
 * button it offers. Pure: no React, no Next, no Stripe.
 *
 * A Program contract or trial (#664) is named, with its end and its teachers, the same for every
 * teacher; it is sold by the owner, so it has no price and no button.
 *
 * The words never name the grant (a workspace on beta access, grandfathered or exempt is told
 * only that it has free access, and no plan), never say "org", "founder", "member", "seat",
 * "tier" or "paywall". A trial or a subscription names its plan ("Your plan: Team plan"). Only the
 * person who started the workspace gets a button and the plan picker, and only when Stripe is set
 * up on this deployment; everyone else reads the status and who to ask. Semester passes and a
 * Program's price are never offered here (ADR 0020): a founder holding a semester code types it
 * under "Have a code?", a quiet disclosure that names no price (#663). A workspace on a semester
 * pass is told so, with its end date and its plan.
 */
import type { WorkspaceAccess } from "./access";
import {
  annualSavingCents,
  PLAN_PRICE_CENTS,
  PLAN_TEACHER_CAPS,
  type CheckoutCadence,
} from "./plans";
import type { PlanChangeRefusal } from "./planChange";
import type { CheckoutChoice } from "./plans";
import type { Plan } from "./stripeConfig";
import { SUPPORT_EMAIL } from "@/lib/site/links";

/**
 * The public site's one price (`src/lib/site/offer.ts`) until the pricing page names the plans.
 * The Billing section words each plan's price from `PLAN_PRICE_CENTS` instead.
 */
export const BILLING_PRICE = "$39.99 a month";
export const BILLING_TRIAL_DAYS = 7;

/** The plans as the glossary names them. */
export const PLAN_NAMES: Record<Plan, string> = {
  individual: "Individual plan",
  team: "Team plan",
};

export const CADENCE_LABELS: Record<CheckoutCadence, string> = {
  year: "Yearly",
  month: "Monthly",
};

export const PLAN_LEGEND = "Plan";
export const CADENCE_LEGEND = "How often to pay";

/** "$14.99", or "$129" for a whole number of dollars. */
export function formatCents(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

/** "1 teacher", "Up to 5 teachers". */
export function planTeachersLabel(cap: number): string {
  return cap === 1 ? "1 teacher" : `Up to ${cap} teachers`;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function priceLabel(plan: Plan, cadence: CheckoutCadence): string {
  return `${formatCents(PLAN_PRICE_CENTS[plan][cadence])} a ${cadence}`;
}

/** Under a plan's name in the picker: "Up to 5 teachers. $399 a year." */
export function planOptionDetail(plan: Plan, cadence: CheckoutCadence): string {
  return `${planTeachersLabel(PLAN_TEACHER_CAPS[plan])}. ${priceLabel(plan, cadence)}.`;
}

/** Under a cadence in the picker, for the chosen plan: "$399 a year. You save $80.88 a year." */
export function cadenceOptionDetail(plan: Plan, cadence: CheckoutCadence): string {
  const price = `${priceLabel(plan, cadence)}.`;
  return cadence === "year"
    ? `${price} You save ${formatCents(annualSavingCents(plan))} a year.`
    : price;
}

/** The link after a refusal that points to a Program. */
export const BILLING_CONTACT_LABEL = "Contact us";

export type BillingAction = "trial" | "subscribe" | "portal";

export interface BillingView {
  /** One or two sentences about where the workspace stands. */
  lines: string[];
  /** The one button, or null for none. */
  action: BillingAction | null;
}

export const BILLING_ACTION_LABELS: Record<BillingAction, string> = {
  trial: "Start your free trial",
  subscribe: "Subscribe",
  portal: "Manage billing",
};

export const BILLING_ASK_FOUNDER = "The person who started this workspace manages billing.";

/** Why a press on a billing button did not open Stripe: one short sentence each. */
export type BillingRefusal =
  | "invalid_choice"
  | "not_configured"
  | "not_founder"
  | "already_subscribed"
  | "no_customer"
  | "rate_limited"
  | "failed"
  /** A semester code that cannot be used, whatever the reason (#663). */
  | "code_refused";

export const BILLING_REFUSAL_MESSAGES: Record<BillingRefusal, string> = {
  invalid_choice: "Choose a plan and how often to pay, then try again.",
  not_configured: "Billing is not available here yet.",
  not_founder: "Only the person who started this workspace can manage billing.",
  already_subscribed: "This workspace already has a subscription. Use Manage billing to change it.",
  no_customer: "This workspace has no billing to manage yet.",
  rate_limited: "Too many tries. Wait a few minutes, then try again.",
  failed: "Billing could not be opened just now. Try again in a moment.",
  code_refused: "This code cannot be used. Check it and try again, or ask whoever gave it to you.",
};

/**
 * Why Checkout did not open for a plan too small for the workspace (#661): the count, the plan's
 * limit, and where to go instead. The page adds a "Contact us" link after it.
 */
export function overCapMessage(plan: Plan, teachers: number): string {
  const limit = lowerFirst(planTeachersLabel(PLAN_TEACHER_CAPS[plan]));
  const fitsTeam = plan === "individual" && teachers <= PLAN_TEACHER_CAPS.team;
  return (
    `This workspace has ${teachers} teachers, counting pending invitations, and the ` +
    `${PLAN_NAMES[plan]} is for ${limit}. ` +
    (fitsTeam
      ? `Choose the ${PLAN_NAMES.team}, or for a school, ask us about a Program.`
      : "For a school, ask us about a Program.")
  );
}

/** ", paid monthly" or ", paid yearly", after the plan (#662). */
const PAID: Record<CheckoutCadence, string> = { month: ", paid monthly", year: ", paid yearly" };

/**
 * "Your plan: Team plan, for up to 5 teachers.", with ", paid yearly" when the cadence is known
 * (#662), or the cap alone for a price with no plan.
 */
function planLine(access: WorkspaceAccess, cadence?: CheckoutCadence | null): string {
  const teachers = lowerFirst(planTeachersLabel(access.teacherCap));
  const plan = access.plan;
  return plan === "individual" || plan === "team"
    ? `Your plan: ${PLAN_NAMES[plan]}, for ${teachers}${cadence ? PAID[cadence] : ""}.`
    : `For ${teachers}.`;
}

// Pinned to one zone so a date renders the same on the server and in any browser. Mountain time,
// where LeaRN's teachers are: in UTC, a trial started after 5 pm read a day later here than on
// Stripe's Checkout, portal and emails. Day before month, as the glossary's examples read:
// "3 November 2026".
const BILLING_TIME_ZONE = "America/Denver";

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: BILLING_TIME_ZONE,
});

/** "3 November 2026", or null for a value that is not a date. */
export function formatBillingDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : DATE.format(date);
}

// The day and month alone: a pass lasts five months, so the year is never in doubt.
const DAY_MONTH = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: BILLING_TIME_ZONE,
});

/** "30 April", in Mountain time, or null for a value that is not a date. */
export function formatPassEndDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : DAY_MONTH.format(date);
}

/**
 * The last day a grant counts, "31 August 2027": the Mountain-time day of the instant before it
 * ends. A Program contract through 31 August ends at the start of 1 September (#664).
 */
export function formatBillingLastDay(iso: string | null): string | null {
  if (!iso) return null;
  const end = new Date(iso).getTime();
  return Number.isNaN(end) ? null : DATE.format(new Date(end - 1));
}

export interface BillingViewOptions {
  /** Stripe is set up on this deployment (`stripeConfigFromEnv()` is not null). */
  configured: boolean;
  /** Neither this person nor this workspace has had a free trial (`may_start_trial`). */
  trialAvailable: boolean;
  /** How often the subscription bills, when its price is known (#662). */
  cadence?: CheckoutCadence | null;
}

export function billingView(access: WorkspaceAccess, options: BillingViewOptions): BillingView {
  const manage = access.canManage && options.configured;
  const state = access.state;
  const lines: string[] = [];
  let action: BillingAction | null = null;

  switch (state.kind) {
    case "semester": {
      // Paid once, nothing renews and nothing to manage: no button for anyone (#663).
      const date = formatPassEndDate(state.endsAt);
      const said = [date ? `Semester pass, ends ${date}.` : "Semester pass.", planLine(access)];
      return { lines: access.canManage ? said : [...said, BILLING_ASK_FOUNDER], action: null };
    }
    case "free":
      // Nothing to pay and nothing to manage, for anyone: no price, no button, no "ask".
      return { lines: ["This workspace has free access. There is nothing to pay."], action: null };
    case "program": {
      // Sold by the owner, never priced or managed here (#664, ADR 0020): one line, the same for
      // every teacher in the workspace, and no Stripe button.
      const date = formatBillingLastDay(state.endsAt);
      const through = date ? ` through ${date},` : "";
      return { lines: [`Program,${through} up to ${state.teacherCap} teachers.`], action: null };
    }
    case "program_trial": {
      const date = formatBillingDate(state.endsAt);
      const ends = date ? ` ends ${date},` : "";
      return { lines: [`Program trial,${ends} up to ${state.teacherCap} teachers.`], action: null };
    }
    case "trial": {
      const date = formatBillingDate(state.endsAt);
      lines.push(date ? `Your free trial ends on ${date}.` : "Your free trial has started.");
      lines.push(
        state.convertsToPaid
          ? "Then your subscription starts."
          : "Your subscription will not start when it ends.",
      );
      lines.push(planLine(access, options.cadence));
      action = "portal";
      break;
    }
    case "active": {
      const date = formatBillingDate(state.periodEndsAt);
      if (state.renews) {
        lines.push(date ? `Your subscription renews on ${date}.` : "Your subscription is active.");
      } else {
        lines.push(
          date ? `Your subscription ends on ${date}.` : "Your subscription will not renew.",
        );
      }
      lines.push(planLine(access, options.cadence));
      action = "portal";
      break;
    }
    case "payment_failed":
      lines.push("A payment did not go through.");
      if (manage) lines.push("Update the card to keep your subscription.");
      action = "portal";
      break;
    case "none":
      lines.push(
        state.status === null
          ? "This workspace does not have a subscription."
          : "Your subscription has ended.",
      );
      if (manage && options.trialAvailable) {
        lines.push(
          `Choose a plan. Both start with a ${BILLING_TRIAL_DAYS}-day free trial: a card is needed ` +
            "to start, and nothing is charged if you cancel before the trial ends.",
        );
        action = "trial";
      } else if (manage) {
        lines.push("Choose a plan to subscribe.");
        action = "subscribe";
      }
      break;
  }

  if (!access.canManage) lines.push(BILLING_ASK_FOUNDER);
  return { lines, action: manage ? action : null };
}

/** The quiet disclosure under the Billing section's state (#663). */
export const OFFER_CODE_SUMMARY = "Have a code?";
export const OFFER_CODE_LABEL = "Code";
export const OFFER_CODE_HINT = "Type it as you were given it. It starts with SEM.";
export const OFFER_CODE_SUBMIT = "Use code";

/**
 * Whether the Billing section offers "Have a code?" (#663): to the person who started the
 * workspace, with Stripe set up, when the workspace has no subscription (or one that has ended)
 * or is on a semester pass, which a new code extends. Never during a trial or a subscription, and
 * never for free access. The Server Function and `check_offer_code` decide again.
 */
export function offersCode(access: WorkspaceAccess, options: BillingViewOptions): boolean {
  return (
    access.canManage &&
    options.configured &&
    (access.state.kind === "none" || access.state.kind === "semester")
  );
}

/** The line after a finished Checkout, once the page shows the subscription it made. */
export function billingConfirmation(access: WorkspaceAccess): string | null {
  if (access.state.kind === "semester") return "Thank you. Your semester pass has started.";
  if (access.state.kind === "trial") return "Thank you. Your free trial has started.";
  if (access.state.kind === "active") return "Thank you. Your subscription has started.";
  return null;
}

/**
 * Why a write was refused in a read-only workspace (#521, docs/glossary.md "Billing"): one
 * sentence, saying what cannot be done and who can change it. Never "paywall" or "upgrade".
 */
export const READ_ONLY_HEADING = "Your workspace is read-only";
export const READ_ONLY_FOR_FOUNDER =
  "Your workspace has no subscription, so nothing can be created or changed until you subscribe in Billing.";
export const READ_ONLY_FOR_COLLEAGUE =
  "Your workspace has no subscription, so nothing can be created or changed: ask the person who started your workspace to subscribe.";
export const READ_ONLY_BILLING_LINK = "Go to Billing";

export function readOnlySentence(canManage: boolean): string {
  return canManage ? READ_ONLY_FOR_FOUNDER : READ_ONLY_FOR_COLLEAGUE;
}

/**
 * Switching plans (#662, ADR 0020): the upgrade buttons, the line about everything else, and one
 * sentence for each refusal. A smaller plan or monthly billing is the owner's step in Stripe, so
 * the page points to support for those.
 */
const SHORT_PLAN_NAMES: Record<Plan, string> = { individual: "Individual", team: "Team" };

/** "Switch to Team", "Switch to annual, save $50.88 a year", "Switch to Team annual, save ...". */
export function upgradeLabel(current: CheckoutChoice, target: CheckoutChoice): string {
  const saving = `save ${formatCents(annualSavingCents(target.plan))} a year`;
  if (current.plan === target.plan) return `Switch to annual, ${saving}`;
  const name = SHORT_PLAN_NAMES[target.plan];
  return current.cadence === target.cadence
    ? `Switch to ${name}`
    : `Switch to ${name} annual, ${saving}`;
}

/** Before the support address, which the page draws as a mailto link. */
export const SMALLER_PLAN_NOTE = "To move to a smaller plan or to monthly, email";

/** After a switch: "Your plan is now the Team plan, paid yearly." */
export function planChangedMessage(choice: CheckoutChoice): string {
  return `Your plan is now the ${PLAN_NAMES[choice.plan]}${PAID[choice.cadence]}.`;
}

export const PLAN_CHANGE_MESSAGES: Record<PlanChangeRefusal | "payment_pending", string> = {
  no_subscription: "This workspace has no subscription to change.",
  payment_failed:
    "A payment did not go through. Update the card in Manage billing, then try again.",
  not_renewing:
    "Your subscription is set to end. Turn it back on in Manage billing, then switch plans.",
  unknown_price: `This plan cannot be changed here. Email ${SUPPORT_EMAIL} and we will help.`,
  same_plan: "This workspace is already on that plan.",
  smaller_plan: `To move to a smaller plan, email ${SUPPORT_EMAIL}.`,
  to_monthly: `To move to monthly billing, email ${SUPPORT_EMAIL}.`,
  payment_pending:
    "The payment for the switch did not go through, so your plan has not changed. Update the card in Manage billing, then try again.",
};

/**
 * What stands instead of the invitation form when the plan is full (#662). The Individual plan
 * holds its founder alone; a full Team points to a Program.
 */
export const INVITE_UPGRADE_LABEL = "Upgrade to Team to add teachers";
export const INVITE_INDIVIDUAL_LINE = "The Individual plan holds 1 teacher.";
export const INVITE_ASK_FOUNDER =
  "Ask the person who started this workspace to switch to the Team plan.";
export const INVITE_PROGRAM_LABEL = "Contact us about Program";

/** "Team holds 5 teachers." */
export function teamFullLine(cap: number): string {
  return `Team holds ${cap} teachers.`;
}
