"use client";

import { useActionState, useId } from "react";
import { FormError } from "@/components/auth/FormError";
import { Button } from "@/components/ui/Button";
import { DEMO_EMAIL_PREFERENCES_FIXED } from "@/lib/emailPreferences/copy";

export interface EmailPreferenceOption {
  /** The category, and the checkbox's name. */
  category: string;
  label: string;
  description: string;
  on: boolean;
}

export type EmailPreferencesState =
  | { status: "idle" }
  | { status: "saved"; on: readonly string[] }
  | { status: "error"; error: string };

export interface EmailPreferencesFormProps {
  action: (state: EmailPreferencesState, formData: FormData) => Promise<EmailPreferencesState>;
  options: readonly EmailPreferenceOption[];
  /** "Payment, security and sign-in emails always send." */
  alwaysSent: string;
  /** The shared demo account: the switches are shown, and cannot be changed. */
  demo: boolean;
}

const INITIAL: EmailPreferencesState = { status: "idle" };

/**
 * The account page's email switches (#707): one checkbox per optional category, and Save. The
 * line under them says which emails have no switch. On the demo account the boxes are shown as
 * they are and cannot be changed.
 */
export function EmailPreferencesForm({
  action,
  options,
  alwaysSent,
  demo,
}: EmailPreferencesFormProps) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const id = useId();
  const error = state.status === "error" ? state.error : null;
  // React resets a form after its action; the boxes then show what was saved.
  const isOn = (option: EmailPreferenceOption) =>
    state.status === "saved" ? state.on.includes(option.category) : option.on;

  return (
    <div>
      <form action={formAction} className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-3" disabled={demo}>
          <legend className="sr-only">Emails you get</legend>
          {options.map((option) => (
            <div
              key={`${option.category}-${state.status === "saved" ? state.on.join() : "initial"}`}
              className="flex items-start gap-3"
            >
              <input
                id={`${id}-${option.category}`}
                type="checkbox"
                name={option.category}
                defaultChecked={isOn(option)}
                aria-describedby={`${id}-${option.category}-about`}
                className="mt-0.5 size-5 shrink-0 cursor-pointer accent-accent disabled:cursor-default"
              />
              <div>
                <label
                  htmlFor={`${id}-${option.category}`}
                  className="block cursor-pointer font-medium text-ink-1"
                >
                  {option.label}
                </label>
                <p id={`${id}-${option.category}-about`} className="text-sm text-ink-2">
                  {option.description}
                </p>
              </div>
            </div>
          ))}
        </fieldset>
        <p className="text-sm text-ink-2">{alwaysSent}</p>
        {demo ? (
          <p className="text-sm text-ink-2">{DEMO_EMAIL_PREFERENCES_FIXED}</p>
        ) : (
          <>
            {error ? <FormError>{error}</FormError> : null}
            <Button type="submit" variant="secondary" disabled={pending} aria-disabled={pending}>
              {pending ? "Saving…" : "Save email settings"}
            </Button>
          </>
        )}
      </form>
      {/* Always in the page, so a screen reader hears it when it fills. */}
      <p role="status" className="mt-3 min-h-5 text-sm text-ink-2">
        {state.status === "saved" ? "Email settings saved." : ""}
      </p>
    </div>
  );
}
