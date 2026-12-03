"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { FormError } from "@/components/auth/FormError";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import type { WorkspaceAccess } from "@/lib/billing/access";
import {
  BILLING_ACTION_LABELS,
  BILLING_CONTACT_LABEL,
  OFFER_CODE_HINT,
  OFFER_CODE_LABEL,
  OFFER_CODE_SUBMIT,
  OFFER_CODE_SUMMARY,
  SMALLER_PLAN_NOTE,
  billingConfirmation,
  billingView,
  offersCode,
  upgradeLabel,
} from "@/lib/billing/billingCopy";
import { upgradeOptions } from "@/lib/billing/planChange";
import type { CheckoutChoice } from "@/lib/billing/plans";
import { OFFER_CODE_MAX } from "@/lib/billing/semester";
import type { Plan } from "@/lib/billing/stripeConfig";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/site/links";
import { textLinkClasses } from "@/components/ui/TextLink";
import { billingActionVariant, billingTone } from "./billingPresentation";
import { PlanPicker } from "./PlanPicker";

/**
 * What a press answered. `contact` adds a "Contact us" link after the sentence: a plan too small
 * for the workspace points to a Program (#661).
 */
export type BillingActionState =
  | { status: "idle" }
  | { status: "error"; error: string; contact?: boolean }
  /** A switch of plan that went through (#662): one sentence to say so. */
  | { status: "done"; message: string };

type BillingFormAction = (
  state: BillingActionState,
  formData: FormData,
) => Promise<BillingActionState>;

export interface BillingSectionProps {
  access: WorkspaceAccess;
  /** Stripe is set up on this deployment. Without it there is never a button. */
  configured: boolean;
  /** Neither this person nor this workspace has had a free trial. */
  trialAvailable: boolean;
  /** Back from a Checkout the server confirmed: thank the teacher once the state shows it. */
  confirmed?: boolean;
  /** The plan the picker chooses first: the one the workspace's teachers fit (#661). */
  defaultPlan?: Plan;
  /** Start your free trial and Subscribe. On success it leaves for Stripe. */
  checkoutAction: BillingFormAction;
  /** Manage billing. On success it leaves for Stripe. */
  portalAction: BillingFormAction;
  /**
   * Have a code? (#663): a semester code's Checkout. On success it leaves for Stripe. Without it
   * (the gallery may leave it out) there is no disclosure.
   */
  codeAction?: BillingFormAction;
  /**
   * The subscription's plan and how often it bills (#662), from its price. With it the state says
   * "paid monthly" or "paid yearly"; null for none or a price the app does not sell.
   */
  current?: CheckoutChoice | null;
  /**
   * Switch to Team, Switch to annual (#662). Without it (the gallery may leave it out) there are
   * no switch buttons.
   */
  planChangeAction?: BillingFormAction;
}

const INITIAL: BillingActionState = { status: "idle" };

/**
 * The Billing section of the workspace page (#519, ADR 0016): where the workspace stands in a
 * sentence or two, and at most one button, for the person who started the workspace only. The
 * buttons are a courtesy: the Server Functions check who is asking again. Free access says only
 * that; it never names where it came from.
 *
 * The state is one `Notice` (#563): a status for free access, a trial or a subscription, and an
 * alert for a failed payment or a workspace without access (`billingTone`), shown with the alert's
 * look but no live role, since it is on the page when it loads. Its first sentence is
 * the title, and the one button sits under the words, as the main action where acting is the
 * point (`billingActionVariant`). After a confirmed Checkout the thanks lead the same notice.
 *
 * Starting the trial or subscribing first asks which plan and how often to pay (`PlanPicker`,
 * #661), inside the same form, so the press sends the choice. Nobody else sees the picker.
 *
 * Under the notice, for the same person, a closed "Have a code?" disclosure (#663, `offersCode`):
 * not a plan card and no price, since semester passes are never advertised. Its form sends the
 * typed code alone to its own Server Function, which answers with one refusal for every code that
 * cannot be used, or leaves for Stripe.
 */
export function BillingSection({
  access,
  configured,
  trialAvailable,
  confirmed = false,
  defaultPlan,
  checkoutAction,
  portalAction,
  codeAction,
  current = null,
  planChangeAction,
}: BillingSectionProps) {
  const view = billingView(access, { configured, trialAvailable, cadence: current?.cadence });
  const thanks = confirmed ? billingConfirmation(access) : null;
  const [title, ...body] = thanks ? [thanks, ...view.lines] : view.lines;
  const [state, submit, pending] = useActionState(
    view.action === "portal" ? portalAction : checkoutAction,
    INITIAL,
  );

  return (
    <section aria-labelledby="billing-heading" className="flex max-w-prose flex-col gap-4">
      <h2 id="billing-heading" className="text-lg font-medium text-ink-1">
        Billing
      </h2>
      <Notice
        role={billingTone(access)}
        live={false}
        title={title}
        action={
          view.action ? (
            <form action={submit} className="flex w-full flex-col items-start gap-4">
              {view.action === "trial" || view.action === "subscribe" ? (
                <PlanPicker defaultPlan={defaultPlan} />
              ) : null}
              {/* Busy, not disabled (docs/04 §11): the label and the width stay while Stripe opens. */}
              <Button
                type="submit"
                variant={billingActionVariant(access, view.action)}
                busy={pending}
              >
                {BILLING_ACTION_LABELS[view.action]}
              </Button>
            </form>
          ) : null
        }
      >
        {body.length > 0 ? body.map((line) => <p key={line}>{line}</p>) : null}
      </Notice>
      {state.status === "error" ? (
        <FormError>
          {state.error}
          {state.contact ? (
            <>
              {" "}
              <a href={SUPPORT_MAILTO} className={textLinkClasses({ kind: "inline" })}>
                {BILLING_CONTACT_LABEL}
              </a>
            </>
          ) : null}
        </FormError>
      ) : null}
      {planChangeAction && current && configured && switchable(access) ? (
        <PlanSwitch current={current} action={planChangeAction} />
      ) : null}
      {codeAction && offersCode(access, { configured, trialAvailable }) ? (
        <OfferCodeForm action={codeAction} />
      ) : null}
    </section>
  );
}

const SUMMARY =
  "tap-target inline-flex cursor-pointer items-center rounded-md px-1 text-sm font-semibold text-accent-ink hover:underline";

/** Have a code? A closed disclosure with one field and one quiet button. */
function OfferCodeForm({ action }: { action: BillingFormAction }) {
  const [state, submit, pending] = useActionState(action, INITIAL);
  return (
    <details>
      <summary className={SUMMARY}>{OFFER_CODE_SUMMARY}</summary>
      <form action={submit} className="mt-3 flex max-w-sm flex-col items-start gap-4">
        <Field
          label={OFFER_CODE_LABEL}
          hint={OFFER_CODE_HINT}
          name="code"
          required
          maxLength={OFFER_CODE_MAX}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="w-full"
          inputClassName="font-mono uppercase"
        />
        <Button type="submit" variant="secondary" busy={pending}>
          {OFFER_CODE_SUBMIT}
        </Button>
        {state.status === "error" ? <FormError>{state.error}</FormError> : null}
      </form>
    </details>
  );
}

/**
 * Whether the person who started the workspace may switch plans here: during a trial or a
 * subscription that renews. A failed payment, or one set to end, goes to Manage billing first.
 */
function switchable(access: WorkspaceAccess): boolean {
  const state = access.state;
  return (
    access.canManage &&
    ((state.kind === "trial" && state.convertsToPaid) || (state.kind === "active" && state.renews))
  );
}

/**
 * Switch plans (#662, ADR 0020): one quiet button per upgrade the plan allows, each its own form
 * sending the plan and cadence it switches to, and a line for everything else, which is an email
 * to support. The Server Function decides again.
 */
function PlanSwitch({ current, action }: { current: CheckoutChoice; action: BillingFormAction }) {
  const [state, submit] = useActionState(action, INITIAL);
  const options = upgradeOptions(current);
  return (
    <div className="flex flex-col items-start gap-3">
      {options.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          {options.map((target) => (
            <form key={`${target.plan}-${target.cadence}`} action={submit}>
              <input type="hidden" name="plan" value={target.plan} />
              <input type="hidden" name="cadence" value={target.cadence} />
              <SwitchButton label={upgradeLabel(current, target)} />
            </form>
          ))}
        </div>
      ) : null}
      <p className="text-sm text-ink-2">
        {SMALLER_PLAN_NOTE}{" "}
        <a href={SUPPORT_MAILTO} className={textLinkClasses({ kind: "inline" })}>
          {SUPPORT_EMAIL}
        </a>
        .
      </p>
      {state.status === "error" ? <FormError>{state.error}</FormError> : null}
      {state.status === "done" ? (
        <p role="status" className="text-sm text-ink-1">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

/** Busy while its own form is sent, not disabled (docs/04 §11). */
function SwitchButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="secondary" busy={pending}>
      {label}
    </Button>
  );
}
