"use client";

import { useActionState } from "react";
import { FocusHeading } from "@/components/status/FocusHeading";
import { Button } from "@/components/ui/Button";
import { TextLink } from "@/components/ui/TextLink";
import { AUTH_HEADING, AUTH_SUBLINE } from "@/components/auth/AuthFrame";
import { FormError } from "@/components/auth/FormError";
import { UNSUBSCRIBE_UNUSABLE } from "@/lib/emailPreferences/copy";

export type UnsubscribeFormState =
  { status: "idle" } | { status: "done" } | { status: "invalid" | "rate_limited" | "unavailable" };

export interface UnsubscribeFormProps {
  action: () => Promise<UnsubscribeFormState>;
  /** "Assignment reminders". */
  label: string;
  /** What the category sends. */
  description: string;
  /** "Payment, security and sign-in emails always send." */
  alwaysSent: string;
  /** Where the switches are, for turning it back on. */
  accountHref: string;
}

const ERRORS: Record<"invalid" | "rate_limited" | "unavailable", string> = {
  invalid: UNSUBSCRIBE_UNUSABLE,
  rate_limited: "Too many tries. Try again in a few minutes.",
  unavailable: "That did not work just now. Try again in a moment.",
};

const INITIAL: UnsubscribeFormState = { status: "idle" };

/** The confirm step of an unsubscribe link (#707): one button, then one line saying it is done. */
export function UnsubscribeForm({
  action,
  label,
  description,
  alwaysSent,
  accountHref,
}: UnsubscribeFormProps) {
  const [state, formAction, pending] = useActionState(action, INITIAL);

  if (state.status === "done") {
    return (
      <section aria-labelledby="unsubscribe-done">
        <FocusHeading id="unsubscribe-done" className={`${AUTH_HEADING} outline-none`}>
          {label} are off.
        </FocusHeading>
        <p className={AUTH_SUBLINE}>{alwaysSent}</p>
        <p>
          <TextLink href={accountHref}>Turn them back on in your account</TextLink>
        </p>
      </section>
    );
  }

  const error = state.status === "idle" ? null : ERRORS[state.status];
  return (
    <section aria-labelledby="unsubscribe-heading">
      <h1 id="unsubscribe-heading" className={AUTH_HEADING}>
        Turn off {label.toLowerCase()}?
      </h1>
      <p className="mb-3 break-words text-ink-2">{description}</p>
      <p className={AUTH_SUBLINE}>{alwaysSent}</p>
      <form action={formAction} className="flex flex-col gap-4">
        {error ? <FormError id="unsubscribe-error">{error}</FormError> : null}
        <Button type="submit" variant="primary" disabled={pending} aria-disabled={pending}>
          {pending ? "Turning off…" : `Turn off ${label.toLowerCase()}`}
        </Button>
      </form>
    </section>
  );
}
