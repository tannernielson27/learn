"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { FieldError } from "@/components/authoring/FieldError";
import { Button } from "@/components/ui/Button";
import { buttonClasses } from "@/components/ui/Button";
import { fieldClasses } from "@/components/ui/fieldClasses";
import { textLinkClasses } from "@/components/ui/TextLink";
import {
  BILLING_CONTACT_LABEL,
  INVITE_ASK_FOUNDER,
  INVITE_INDIVIDUAL_LINE,
  INVITE_PROGRAM_LABEL,
  INVITE_UPGRADE_LABEL,
  teamFullLine,
} from "@/lib/billing/billingCopy";
import type { InviteLimit } from "@/lib/billing/planChange";
import { SUPPORT_MAILTO } from "@/lib/site/links";

export type InviteColleagueState =
  { status: "idle" } | { status: "sent"; email: string } | { status: "error"; error: string };

export interface InviteColleagueFormProps {
  action: (state: InviteColleagueState, formData: FormData) => Promise<InviteColleagueState>;
  /**
   * The plan's limit (#662, `inviteLimit`): anything but `open` stands in place of the form. Left
   * out, the form is drawn; `create_org_invite` decides either way.
   */
  limit?: InviteLimit;
}

/** The id of the Billing section's heading, where "Upgrade to Team" leads. */
export const BILLING_ANCHOR = "#billing-heading";

const INITIAL: InviteColleagueState = { status: "idle" };

/**
 * One email field: the colleague's address. The answer is a sentence under the field, an error
 * tied to it or a note that the email went. The address comes back as text and is drawn as text.
 */
export function InviteColleagueForm({ action, limit }: InviteColleagueFormProps) {
  return limit && limit.kind !== "open" ? (
    <PlanFull limit={limit} />
  ) : (
    <InviteForm action={action} />
  );
}

/**
 * In place of the form when the plan holds no more teachers (#662): the Individual plan's one
 * teacher, with the way to Team for the person who started the workspace; or a full Team, with a
 * way to ask about a Program.
 */
function PlanFull({ limit }: { limit: Exclude<InviteLimit, { kind: "open" }> }) {
  const link = textLinkClasses({ kind: "inline" });
  if (limit.kind === "team_full") {
    return (
      <p className="max-w-prose text-ink-2">
        {teamFullLine(limit.cap)}{" "}
        <a href={SUPPORT_MAILTO} className={link}>
          {INVITE_PROGRAM_LABEL}
        </a>
      </p>
    );
  }
  return (
    <div className="flex max-w-prose flex-col items-start gap-3">
      <p className="text-ink-2">
        {INVITE_INDIVIDUAL_LINE}
        {limit.canManage && !limit.upgrade ? (
          <>
            {" "}
            <a href={SUPPORT_MAILTO} className={link}>
              {BILLING_CONTACT_LABEL}
            </a>
          </>
        ) : null}
      </p>
      {limit.canManage ? null : <p className="text-ink-2">{INVITE_ASK_FOUNDER}</p>}
      {limit.upgrade ? (
        <a href={BILLING_ANCHOR} className={buttonClasses({ variant: "primary" })}>
          {INVITE_UPGRADE_LABEL}
        </a>
      ) : null}
    </div>
  );
}

/** The form itself: one email field and one button. */
function InviteForm({ action }: Pick<InviteColleagueFormProps, "action">) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  // Controlled, so React's reset after an action never wipes an address that was refused.
  const [email, setEmail] = useState("");
  // An answer is handled once, as it arrives: a sent invitation empties the field for the next.
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    if (state.status === "sent") setEmail("");
  }
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const error = state.status === "error" ? state.error : null;

  useEffect(() => {
    if (state.status !== "idle") inputRef.current?.focus();
  }, [state]);

  return (
    <form action={formAction} className="flex flex-col gap-3 sm:max-w-md">
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-email`} className="text-sm font-medium text-ink-1">
          Colleague&apos;s email address
        </label>
        <input
          ref={inputRef}
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="off"
          inputMode="email"
          required
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={fieldClasses("px-3 text-base")}
        />
        {error ? (
          <FieldError id={`${id}-error`} role="alert">
            {error}
          </FieldError>
        ) : null}
        {state.status === "sent" ? (
          <p role="status" className="text-sm break-words text-ink-1">
            Invitation sent to {state.email}.
          </p>
        ) : null}
      </div>
      <div>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Sending invitation…" : "Send invitation"}
        </Button>
      </div>
    </form>
  );
}
