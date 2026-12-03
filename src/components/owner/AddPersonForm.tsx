"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { FieldError } from "@/components/ui/FieldError";
import { Notice } from "@/components/ui/Notice";
import { fieldClasses } from "@/components/ui/fieldClasses";
import { ACCOUNT_NAME_MAX_LENGTH } from "@/lib/auth/displayNameLimits";
import {
  ADD_PERSON_IDLE,
  DESTINATIONS,
  DESTINATION_LABELS,
  REASON_MAX_LENGTH,
  type AddPersonField,
  type AddPersonState,
  type Destination,
  type ResendInviteState,
} from "@/lib/owner/addPersonState";

export interface AddPersonFormProps {
  action: (state: AddPersonState, formData: FormData) => Promise<AddPersonState>;
  /** Send again: posts `profile_id` and `destination` from the answer the form just got. */
  resendAction: (state: ResendInviteState, formData: FormData) => Promise<ResendInviteState>;
}

const CHOICE =
  "tap-target flex cursor-pointer items-start gap-3 rounded-sm border border-line-field bg-surface-1 px-3.5 py-3 text-base text-ink-1 transition-colors duration-fast hover:border-ink-2 has-checked:border-accent has-checked:bg-accent-soft";
const LABEL = "text-sm font-medium text-ink-1";

const ADDED_WHERE: Record<Destination, string> = {
  shared_workspace_teacher: "as a teacher in the shared LeaRN workspace",
  own_workspace_free: "as a teacher with their own workspace and free access",
};

/**
 * Add a person (#687): an address, a name, where they go and, for a workspace of their own, why
 * they get free access. The answer is a sentence: a field's error under that field, a refusal at
 * the foot, or a note that they were added. If the invitation did not send, the note says so and
 * offers Send again. Addresses and names come back as text and are drawn as text.
 */
export function AddPersonForm({ action, resendAction }: AddPersonFormProps) {
  const [state, formAction, pending] = useActionState(action, ADD_PERSON_IDLE);
  // Controlled, so React's reset after an action never wipes what was refused.
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [destination, setDestination] = useState<Destination>("shared_workspace_teacher");
  const [reason, setReason] = useState("");
  // An answer is handled once, as it arrives: an added person empties the form for the next.
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    if (state.status === "added") {
      setEmail("");
      setName("");
      setReason("");
    }
  }

  const id = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const destinationRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.status === "idle") return;
    if (state.status === "error" && state.field) {
      const fields: Record<AddPersonField, { current: HTMLElement | null }> = {
        email: emailRef,
        name: nameRef,
        destination: destinationRef,
        reason: reasonRef,
      };
      fields[state.field].current?.focus();
    } else {
      answerRef.current?.focus();
    }
  }, [state]);

  const fieldError = (field: AddPersonField) =>
    state.status === "error" && state.field === field ? state.message : null;
  const errorId = (field: AddPersonField) => `${id}-${field}-error`;
  const described = (field: AddPersonField) => (fieldError(field) ? errorId(field) : undefined);

  return (
    <div className="flex flex-col gap-5">
      <form action={formAction} className="flex flex-col gap-5 sm:max-w-md" noValidate>
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-email`} className={LABEL}>
            Email address
          </label>
          <input
            ref={emailRef}
            id={`${id}-email`}
            name="email"
            type="email"
            autoComplete="off"
            inputMode="email"
            required
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={fieldError("email") ? true : undefined}
            aria-describedby={described("email")}
            className={fieldClasses("px-3 text-base")}
          />
          {fieldError("email") ? (
            <FieldError id={errorId("email")}>{fieldError("email")}</FieldError>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-name`} className={LABEL}>
            Name
          </label>
          <input
            ref={nameRef}
            id={`${id}-name`}
            name="name"
            type="text"
            autoComplete="off"
            required
            maxLength={ACCOUNT_NAME_MAX_LENGTH}
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={fieldError("name") ? true : undefined}
            aria-describedby={described("name")}
            className={fieldClasses("px-3 text-base")}
          />
          {fieldError("name") ? (
            <FieldError id={errorId("name")}>{fieldError("name")}</FieldError>
          ) : null}
        </div>

        <fieldset className="flex flex-col gap-2" aria-describedby={described("destination")}>
          <legend className={`mb-2 ${LABEL}`}>Where they go</legend>
          {DESTINATIONS.map((value, index) => (
            <label key={value} className={CHOICE}>
              <input
                ref={index === 0 ? destinationRef : undefined}
                type="radio"
                name="destination"
                value={value}
                checked={destination === value}
                onChange={() => setDestination(value)}
                className="mt-0.5 size-5 shrink-0 accent-accent"
              />
              <span>{DESTINATION_LABELS[value]}</span>
            </label>
          ))}
          {fieldError("destination") ? (
            <FieldError id={errorId("destination")}>{fieldError("destination")}</FieldError>
          ) : null}
        </fieldset>

        {destination === "own_workspace_free" ? (
          <div className="motion-enter flex flex-col gap-2">
            <label htmlFor={`${id}-reason`} className={LABEL}>
              Why they get free access
            </label>
            <textarea
              ref={reasonRef}
              id={`${id}-reason`}
              name="reason"
              required
              rows={3}
              maxLength={REASON_MAX_LENGTH}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              aria-invalid={fieldError("reason") ? true : undefined}
              aria-describedby={described("reason")}
              className={fieldClasses("px-3 py-2 text-base")}
            />
            {fieldError("reason") ? (
              <FieldError id={errorId("reason")}>{fieldError("reason")}</FieldError>
            ) : null}
          </div>
        ) : null}

        {state.status === "error" && !state.field ? (
          <Notice role="alert">{state.message}</Notice>
        ) : null}

        <div>
          <Button type="submit" variant="primary" busy={pending}>
            Add person
          </Button>
        </div>
      </form>

      {state.status === "added" ? (
        <AddedNotice
          key={`${state.profileId}:${state.emailSent}`}
          state={state}
          resendAction={resendAction}
          answerRef={answerRef}
        />
      ) : null}
    </div>
  );
}

function AddedNotice({
  state,
  resendAction,
  answerRef,
}: {
  state: Extract<AddPersonState, { status: "added" }>;
  resendAction: AddPersonFormProps["resendAction"];
  answerRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [resent, resendFormAction, resending] = useActionState(resendAction, {
    status: "idle",
  } as ResendInviteState);
  const where = ADDED_WHERE[state.destination];

  if (state.emailSent || resent.status === "sent") {
    return (
      <Notice ref={answerRef} tabIndex={-1} className="outline-none">
        <span className="break-words">
          Added {state.email} {where}. The invitation is on its way.
        </span>
      </Notice>
    );
  }

  return (
    <Notice
      ref={answerRef}
      tabIndex={-1}
      role="alert"
      title="Added, but the email did not send"
      className="outline-none"
      action={
        <form action={resendFormAction}>
          <input type="hidden" name="profile_id" value={state.profileId} />
          <input type="hidden" name="destination" value={state.destination} />
          <Button type="submit" variant="secondary" size="sm" busy={resending}>
            Send again
          </Button>
        </form>
      }
    >
      <span className="break-words">
        {state.email} is {where.replace(/^as /, "")}, but has not been told.
      </span>
      {resent.status === "error" ? <span className="mt-2 block">{resent.message}</span> : null}
    </Notice>
  );
}
