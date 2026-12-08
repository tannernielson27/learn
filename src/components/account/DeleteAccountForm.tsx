"use client";

import { useActionState, useEffect, useId } from "react";
import { FormError } from "@/components/auth/FormError";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { fieldClasses } from "@/components/ui/fieldClasses";
import type { DeleteAccountState } from "@/lib/account/deleteRequest";
import type { Colleague } from "@/lib/account/deletion";

export interface DeleteAccountFormProps {
  action: (state: DeleteAccountState, formData: FormData) => Promise<DeleteAccountState>;
  /** The address to type again, shown so nobody has to guess which one. */
  email: string;
  /** Set for a founder whose workspace other teachers are in: one of them takes over. */
  colleagues?: readonly Colleague[];
  /** Set for the last teacher of a workspace students depend on: the box to agree it closes. */
  closeWorkspace?: string | null;
}

const INITIAL: DeleteAccountState = { status: "idle" };

/**
 * The last step of "Delete your account" (#708). The person types the address they sign in with;
 * a founder chooses who takes over; the last teacher of a workspace with students ticks that it
 * closes. On success the Server Function sends them to the screen that shows the date.
 */
export function DeleteAccountForm({
  action,
  email,
  colleagues = [],
  closeWorkspace = null,
}: DeleteAccountFormProps) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const id = useId();
  const errorId = `${id}-error`;
  const error = state.status === "error" ? state.error : null;

  useEffect(() => {
    if (state.status === "error") document.getElementById(`${id}-email`)?.focus();
  }, [state, id]);

  return (
    <form
      action={formAction}
      className="flex flex-col gap-5 border border-l-4 border-rule-strong p-4 sm:p-5"
    >
      {colleagues.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-successor`} className="text-sm font-semibold text-ink-1">
            Who takes over the workspace
          </label>
          <select
            id={`${id}-successor`}
            name="successor"
            required
            defaultValue=""
            className={fieldClasses("h-13 px-3.5 text-lg")}
          >
            <option value="" disabled>
              Choose a colleague
            </option>
            {colleagues.map((colleague) => (
              <option key={colleague.id} value={colleague.id}>
                {colleague.name ?? "A teacher with no name yet"}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {closeWorkspace ? (
        <label className="flex items-start gap-3 text-ink-1">
          <input
            type="checkbox"
            name="closeWorkspace"
            required
            className="mt-1 size-5 shrink-0 accent-(--accent)"
          />
          <span>{closeWorkspace}</span>
        </label>
      ) : null}

      <Field
        id={`${id}-email`}
        label="Type your email address to confirm"
        hint={<span className="break-words">You sign in with {email}.</span>}
        name="confirmEmail"
        type="email"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        aria-describedby={error ? errorId : undefined}
      />

      {error ? <FormError id={errorId}>{error}</FormError> : null}

      <Button
        type="submit"
        variant="primary"
        busy={pending}
        className="self-start whitespace-normal text-left"
      >
        Delete my account in 14 days
      </Button>
    </form>
  );
}
