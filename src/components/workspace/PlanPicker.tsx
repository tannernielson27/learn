"use client";

import { useId, useState } from "react";
import {
  CADENCE_LABELS,
  CADENCE_LEGEND,
  PLAN_LEGEND,
  PLAN_NAMES,
  cadenceOptionDetail,
  planOptionDetail,
} from "@/lib/billing/billingCopy";
import { CHECKOUT_CADENCES, type CheckoutCadence } from "@/lib/billing/plans";
import { PLANS, type Plan } from "@/lib/billing/stripeConfig";

export interface PlanPickerProps {
  /** The plan chosen first: the one the workspace fits, from the page. */
  defaultPlan?: Plan;
}

// The look of a choice in the sign-up form, without its colour transition: motion here would be
// a colour change, and docs/04 keeps motion to transform and opacity.
const CHOICE =
  "tap-target flex cursor-pointer items-start gap-3 rounded-sm border border-line-field bg-surface-1 px-3.5 py-3 text-base text-ink-1 hover:border-ink-2 has-checked:border-accent has-checked:bg-accent-soft";
const RADIO = "mt-0.5 size-5 shrink-0 accent-accent";
const LEGEND = "mb-2 text-sm font-semibold text-ink-1";

/**
 * Which plan, and how often to pay (#661, ADR 0020): two native radio groups, each a fieldset
 * with its legend, so the arrow keys move within a group and Tab between them. Yearly is chosen
 * first, and its saving is said for the plan chosen. Each radio is named by its plan or cadence
 * alone and described by its limit and price, which follow the other group's choice.
 *
 * Only inside the Billing section's form, for the person who started the workspace: the Server
 * Function reads `plan` and `cadence` and checks them again. No semester and no Program here.
 */
export function PlanPicker({ defaultPlan = "individual" }: PlanPickerProps) {
  const id = useId();
  const [plan, setPlan] = useState<Plan>(defaultPlan);
  const [cadence, setCadence] = useState<CheckoutCadence>("year");

  return (
    <div className="flex w-full flex-col gap-4 text-ink-1">
      <fieldset className="flex flex-col gap-2">
        <legend className={LEGEND}>{PLAN_LEGEND}</legend>
        {PLANS.map((option) => (
          <label key={option} className={CHOICE}>
            <input
              type="radio"
              name="plan"
              value={option}
              checked={plan === option}
              onChange={() => setPlan(option)}
              aria-labelledby={`${id}-plan-${option}`}
              aria-describedby={`${id}-plan-${option}-detail`}
              className={RADIO}
            />
            <span className="flex flex-col">
              <span id={`${id}-plan-${option}`} className="font-medium">
                {PLAN_NAMES[option]}
              </span>
              <span id={`${id}-plan-${option}-detail`} className="text-sm text-ink-2">
                {planOptionDetail(option, cadence)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className={LEGEND}>{CADENCE_LEGEND}</legend>
        {CHECKOUT_CADENCES.map((option) => (
          <label key={option} className={CHOICE}>
            <input
              type="radio"
              name="cadence"
              value={option}
              checked={cadence === option}
              onChange={() => setCadence(option)}
              aria-labelledby={`${id}-cadence-${option}`}
              aria-describedby={`${id}-cadence-${option}-detail`}
              className={RADIO}
            />
            <span className="flex flex-col">
              <span id={`${id}-cadence-${option}`} className="font-medium">
                {CADENCE_LABELS[option]}
              </span>
              <span id={`${id}-cadence-${option}-detail`} className="text-sm text-ink-2">
                {cadenceOptionDetail(plan, option)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}
