import type { Metadata } from "next";
import Link from "next/link";
import { buttonClasses } from "@/components/ui/Button";
import { textLinkClasses } from "@/components/ui/TextLink";
import { SIGN_UP_PATH } from "@/lib/auth/accountPaths";
import { readLandingEntry } from "@/lib/auth/visitor";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/site/links";
import {
  OFFER_CADENCES,
  OFFER_DESCRIPTION,
  OFFER_PER,
  OFFER_PROGRAM_TRIAL_DAYS,
  OFFER_STUDENTS_FREE,
  OFFER_TIERS,
  OFFER_TRIAL,
  OFFER_TRIAL_DAYS,
  OFFER_TRIAL_TERMS,
  annualSaving,
  formatAmount,
  type OfferCadence,
  type OfferTier,
} from "@/lib/site/offer";

export const metadata: Metadata = {
  title: "Pricing",
  description: OFFER_DESCRIPTION,
};

/**
 * What every subscription comes with (ADR 0016, ADR 0020). Every line is true today. The trial's
 * terms are not repeated here: they sit under the button, where the choice is made.
 */
const INCLUDED = [
  `A ${OFFER_TRIAL} on Individual and Team.`,
  "Pay for the year at once and save, or pay month by month.",
  `${OFFER_STUDENTS_FREE}. Students never pay and are never asked for a card.`,
  "Cancel any time from Manage billing.",
] as const;

const FAQ = [
  {
    id: "students",
    question: "Do students pay?",
    answer:
      "No. Students never pay. They join a live session with a join code, or join a class with a free account of their own.",
  },
  {
    id: "after-trial",
    question: "What happens after the free trial?",
    answer:
      `When the ${OFFER_TRIAL_DAYS} days end, the card you entered is charged for the year or the ` +
      "month you chose, then again at the start of each one. Cancel before the trial ends and nothing is charged.",
  },
  {
    id: "cancel",
    question: "How do I cancel?",
    answer:
      "The teacher who started the workspace opens Manage billing in the Billing section of the workspace page. Access lasts to the end of the year or month already paid for, and there are no refunds for part of a month or a year.",
  },
  {
    id: "lapsed",
    question: "What happens if the subscription ends?",
    answer:
      "The workspace becomes read-only for teachers: every quiz, class and result can still be read, but nothing new can be created or started. Assignments already open run to their close, and nothing is deleted.",
  },
] as const;

const CADENCE_LABELS: Record<OfferCadence, string> = { year: "Annual", month: "Monthly" };

// A question in the serif, as the landing page sets its small heads; its answer at reading width.
const QUESTION = "font-read text-xl leading-snug text-ink-1";
const ANSWER = "measure mt-2 leading-relaxed text-ink-2";
const CARD = "flex flex-col rounded-md border border-line bg-surface-1 p-5 sm:p-6";
const CARD_HEADING = "font-read text-2xl leading-snug text-ink-1";

/**
 * Annual or monthly (#667). Native radios, annual checked in the markup, and CSS (`[data-cadence]`
 * in globals.css) shows the chosen price: it works with no JavaScript, and arrow keys move the
 * choice as in any radio group. Clinical blue marks the chosen one, since it can be pressed.
 */
function CadencePicker() {
  return (
    <fieldset>
      <legend className="sr-only">Pay</legend>
      <div className="inline-flex rounded-md border border-line bg-surface-1 p-0.5">
        {OFFER_CADENCES.map((cadence) => (
          <label
            key={cadence}
            className={
              "tap-target inline-flex cursor-pointer items-center rounded-sm px-4 font-medium text-ink-2 " +
              "transition-[background-color,color] duration-fast hover:bg-surface-2 hover:text-ink-1 " +
              "has-checked:bg-accent-soft has-checked:text-accent-ink " +
              "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
            }
          >
            <input
              type="radio"
              name="cadence"
              value={cadence}
              defaultChecked={cadence === OFFER_CADENCES[0]}
              className="sr-only"
            />
            {CADENCE_LABELS[cadence]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function TierCard({ tier }: { tier: OfferTier }) {
  const headingId = `${tier.id}-heading`;
  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h3 id={headingId} className={CARD_HEADING}>
        {tier.name}
      </h3>
      <p className="mt-1 font-medium text-ink-1">{tier.teacherLine}</p>
      <p className="mt-3 leading-relaxed text-ink-2">{tier.summary}</p>
      <div className="mt-6">
        {OFFER_CADENCES.map((cadence) => (
          <div key={cadence} data-cadence={cadence}>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="display-hero">{formatAmount(tier.amounts[cadence])}</span>{" "}
              <span className="font-ui text-lg text-ink-2">{OFFER_PER[cadence]}</span>
            </p>
            <p className="mt-2 text-sm leading-relaxed text-ink-2">
              {cadence === "year"
                ? `Paid once a year. Save ${formatAmount(annualSaving(tier))} a year.`
                : "Paid every month."}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-6 border-t border-line pt-4 text-ink-1">{OFFER_TRIAL}</p>
    </section>
  );
}

/** A nursing program's subscription is agreed with us: no price on the site, ever (ADR 0020). */
function ProgramCard() {
  return (
    <section aria-labelledby="program-heading" className={`${CARD} md:col-span-2 lg:col-span-1`}>
      <h3 id="program-heading" className={CARD_HEADING}>
        For nursing programs
      </h3>
      <p className="mt-1 font-medium text-ink-1">Your whole faculty</p>
      <p className="mt-3 leading-relaxed text-ink-2">
        One subscription for a whole nursing program, with as many teachers as we agree together.
        Paid by invoice, and purchase orders are welcome. A program starts with a free{" "}
        {OFFER_PROGRAM_TRIAL_DAYS}-day trial.
      </p>
      <p className="mt-6 border-t border-line pt-4">
        <a href={SUPPORT_MAILTO} className={textLinkClasses()}>
          Contact us
        </a>
      </p>
    </section>
  );
}

/**
 * The public prices (#522, #667). The head and the one action first, so on a phone the free trial
 * button and what it commits to sit in the first screen; then Individual and Team with the
 * annual or monthly choice (annual first, owner 2026-12-02), and nursing programs, who ask us; then
 * a few answers. The action is the landing page's own (`landingEntry`), so a signed-in teacher is
 * offered their quizzes rather than a second account.
 *
 * #563: the site's editorial look. The headline and the action sit side by side from 1024px, the
 * action in a ruled column of its own; the prices and the questions follow, each under a
 * near-black rule. Every amount comes from `@/lib/site/offer`.
 */
export default async function PricingPage() {
  const entry = await readLandingEntry();
  // A signed-in teacher is offered their quizzes, which commits to nothing; only the free trial
  // button carries its terms.
  const isTrial = entry.href === SIGN_UP_PATH;

  return (
    <article className="flex flex-col gap-16 sm:gap-20">
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-12">
        <header className="lg:col-span-6">
          <p className="eyebrow">Pricing</p>
          <h1 className="display-section mt-4">One teacher or a whole team.</h1>
          <p className="measure mt-6 text-lg leading-relaxed text-ink-2">
            Subscribe for yourself, or for teachers who share one workspace. Students never pay.
          </p>
        </header>

        <section
          aria-labelledby="start-heading"
          className="border-t border-rule-strong pt-6 lg:col-span-5 lg:col-start-8 lg:mt-3"
        >
          <h2 id="start-heading" className="sr-only">
            Get started
          </h2>
          {/* The action and what it commits to, together: on a phone both sit in the first screen. */}
          <div>
            <Link
              href={entry.href}
              aria-describedby={isTrial ? "trial-terms" : undefined}
              className={buttonClasses({ variant: "primary", size: "lg", block: true })}
            >
              {entry.label}
            </Link>
            {isTrial ? (
              <p id="trial-terms" className="mt-3 text-sm leading-relaxed text-ink-2">
                {OFFER_TRIAL_TERMS}
              </p>
            ) : null}
          </div>
          <ul className="mt-8 flex flex-col divide-y divide-line border-y border-line">
            {INCLUDED.map((line) => (
              <li key={line} className="py-3 leading-relaxed text-ink-1">
                {line}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section
        aria-labelledby="prices-heading"
        data-cadence-picker=""
        className="border-t border-rule-strong pt-6"
      >
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <h2 id="prices-heading" className="display-section">
            Prices
          </h2>
          <CadencePicker />
        </div>
        <div className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {OFFER_TIERS.map((tier) => (
            <TierCard key={tier.id} tier={tier} />
          ))}
          <ProgramCard />
        </div>
      </section>

      <section aria-labelledby="faq-heading" className="border-t border-rule-strong pt-6">
        <div className="grid gap-8 lg:grid-cols-12 lg:gap-12">
          <h2 id="faq-heading" className="display-section lg:col-span-4">
            Common questions
          </h2>
          <dl className="flex flex-col divide-y divide-line text-ink-1 lg:col-span-7 lg:col-start-6">
            {FAQ.map((item) => (
              <div key={item.id} className="py-5 first:pt-0">
                <dt className={QUESTION}>{item.question}</dt>
                <dd className={ANSWER}>{item.answer}</dd>
              </div>
            ))}
            <div className="pt-5">
              <dt className={QUESTION}>Can a school pay for a program?</dt>
              <dd className={ANSWER}>
                Yes. Email{" "}
                <a href={SUPPORT_MAILTO} className={textLinkClasses({ kind: "inline" })}>
                  {SUPPORT_EMAIL}
                </a>{" "}
                and we will work out the right setup with you.
              </dd>
            </div>
          </dl>
        </div>
      </section>
    </article>
  );
}
