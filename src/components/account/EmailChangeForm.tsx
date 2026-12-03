"use client";

import { useActionState, useEffect, useId, useRef } from "react";
import { FormError } from "@/components/auth/FormError";
import { PasswordField } from "@/components/auth/PasswordField";
import { Button } from "@/components/ui/Button";
import { fieldClasses } from "@/components/ui/fieldClasses";

export type EmailChangeState =
  | { status: "idle" }
  | { status: "sent"; newEmail: string }
  | { status: "error"; error: string; field?: "email" | "password" };

export interface EmailChangeFormProps {
  /** `requestEmailChange`. */
  action: (state: EmailChangeState, formData: FormData) => Promise<EmailChangeState>;
}

const INITIAL: EmailChangeState = { status: "idle" };

/**
 * The new sign-in email and the current password (#704). On success the page refreshes into the
 * waiting state; until then a line says where the links went.
 */
export function EmailChangeForm({ action }: EmailChangeFormProps) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const errorId = `${id}-error`;
  const error = state.status === "error" ? state : null;

  useEffect(() => {
    if (state.status !== "error") return;
    (state.field === "password" ? passwordRef : emailRef).current?.focus();
  }, [state]);

  return (
    <div>
      <form action={formAction} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-email`} className="text-sm font-semibold text-ink-1">
            New email address
          </label>
          <input
            ref={emailRef}
            id={`${id}-email`}
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={254}
            aria-invalid={error?.field === "email" ? true : undefined}
            aria-describedby={error?.field === "email" ? errorId : undefined}
            className={fieldClasses("h-13 px-3.5 text-lg")}
          />
        </div>
        <PasswordField
          id={`${id}-password`}
          label="Current password"
          autoComplete="current-password"
          inputRef={passwordRef}
          invalid={error?.field === "password"}
          errorId={error?.field === "password" ? errorId : undefined}
        />
        {error ? <FormError id={errorId}>{error.error}</FormError> : null}
        <Button type="submit" variant="primary" disabled={pending} aria-disabled={pending}>
          {pending ? "Sending…" : "Change email"}
        </Button>
      </form>
      {/* Always in the page, so a screen reader hears it when it fills. */}
      <p role="status" className="mt-3 min-h-5 text-sm break-words text-ink-2">
        {state.status === "sent"
          ? `Links sent to your current address and to ${state.newEmail}.`
          : ""}
      </p>
    </div>
  );
}
