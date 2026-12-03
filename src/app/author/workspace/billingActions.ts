"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { BillingActionState } from "@/components/workspace/BillingSection";
import { requireAuthor } from "@/lib/authoring/session";
import {
  BILLING_REFUSAL_MESSAGES,
  overCapMessage,
  PLAN_CHANGE_MESSAGES,
  planChangedMessage,
} from "@/lib/billing/billingCopy";
import { changePlan } from "@/lib/billing/changePlan";
import {
  openPortal,
  startCheckout,
  startSemesterCheckout,
  type BillingOutcome,
} from "@/lib/billing/checkout";
import { billingDeps, planChangeDeps, semesterDeps } from "@/lib/billing/checkoutDeps";
import { parseCheckoutChoice } from "@/lib/billing/plans";
import { parseOfferCodeInput } from "@/lib/billing/semester";
import { WORKSPACE_PATH } from "@/lib/workspace/workspace";

/**
 * The Billing section's two buttons (#519): Start your free trial or Subscribe, and Manage
 * billing; and its "Have a code?" form (#663). The form sends one thing, the plan and cadence chosen in the picker (#661), checked
 * here with zod: Individual or Team, monthly or yearly, and nothing else (a semester is refused).
 * Nothing else is read from it. The workspace is the caller's own, from `requireAuthor`; the
 * account and its address are the auth server's (`getUser`); whether the caller started the
 * workspace, and how many teachers it has, are read again inside `startCheckout` and `openPortal`.
 * Success leaves for Stripe's hosted page.
 */
async function verifiedCaller() {
  const { supabase, orgId } = await requireAuthor(WORKSPACE_PATH);
  const { data, error } = await supabase.auth.getUser();
  const user = error ? null : data.user;
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(WORKSPACE_PATH)}`);
  const caller = { userId: user.id, email: user.email ?? "", orgId };
  const input = { supabase, orgId, userId: user.id, requestHeaders: await headers() };
  return { caller, input };
}

function answer(outcome: BillingOutcome): BillingActionState {
  // Outside any try, because redirect() works by throwing.
  if (outcome.ok) redirect(outcome.url);
  if (outcome.reason === "over_cap") {
    return {
      status: "error",
      error: overCapMessage(outcome.plan, outcome.teachers),
      contact: true,
    };
  }
  return { status: "error", error: BILLING_REFUSAL_MESSAGES[outcome.reason] };
}

export async function startCheckoutAction(
  _previous: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const { caller, input } = await verifiedCaller();
  const deps = billingDeps(input);
  const choice = parseCheckoutChoice(formData);
  if (!choice) return { status: "error", error: BILLING_REFUSAL_MESSAGES.invalid_choice };
  return answer(await startCheckout(caller, choice, deps));
}

export async function openPortalAction(): Promise<BillingActionState> {
  const { caller, input } = await verifiedCaller();
  return answer(await openPortal(caller, billingDeps(input)));
}

/**
 * Have a code? (#663, ADR 0020). The form sends one thing, the typed code, which is passed as it
 * was typed (trimmed, at most 64 characters) to `check_offer_code`: the database decides what a
 * code is, so a malformed one is refused exactly as an unknown one is. The press is counted on
 * the caller's network first (`takeOfferCodeAttempt`, the shared store), the account is the one
 * Supabase Auth verified, and only the service-role client asks the database. Success leaves for
 * a one-time Checkout of the code's semester price; every refusal about the code is one sentence.
 */
export async function redeemOfferCodeAction(
  _previous: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const { caller, input } = await verifiedCaller();
  return answer(
    await startSemesterCheckout(caller, parseOfferCodeInput(formData), semesterDeps(input)),
  );
}

/**
 * Switch plans (#662, ADR 0020): Switch to Team, Switch to annual. The form sends the plan and
 * cadence it switches to, checked with zod exactly as Checkout's are (Individual or Team, monthly
 * or yearly, never a semester). `changePlan` counts the press (`takeBillingSession`), reads the
 * founder again, makes upgrades only, and swaps the subscription's price in Stripe. On success the
 * page is drawn again with the new plan and a line that says so; nothing leaves for Stripe.
 */
export async function changePlanAction(
  _previous: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const { caller, input } = await verifiedCaller();
  const choice = parseCheckoutChoice(formData);
  if (!choice) return { status: "error", error: BILLING_REFUSAL_MESSAGES.invalid_choice };
  const outcome = await changePlan(caller, choice, planChangeDeps(input));
  if (!outcome.ok) {
    const reason = outcome.reason;
    return {
      status: "error",
      error:
        reason in PLAN_CHANGE_MESSAGES
          ? PLAN_CHANGE_MESSAGES[reason as keyof typeof PLAN_CHANGE_MESSAGES]
          : BILLING_REFUSAL_MESSAGES[reason as keyof typeof BILLING_REFUSAL_MESSAGES],
    };
  }
  revalidatePath(WORKSPACE_PATH);
  return { status: "done", message: planChangedMessage(outcome.choice) };
}
