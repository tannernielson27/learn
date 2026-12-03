"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { SignUpConsent } from "@/components/site/SignUpConsent";
import { Button } from "@/components/ui/Button";
import type { SignUpRole } from "@/lib/auth/signUp";
import { DisplayNameField } from "./DisplayNameField";
import { FormError } from "./FormError";

export type FinishSignUpField = "role" | "displayName";

export type FinishSignUpState =
  { status: "idle" } | { status: "error"; error: string; field: FinishSignUpField | null };

export interface FinishSignUpFormProps {
  /** `finishGoogleSignUp`; on success it redirects, so only a refusal comes back. */
  action: (state: FinishSignUpState, formData: FormData) => Promise<FinishSignUpState>;
  /** The name Google gave, to start the field with. */
  defaultName: string;
  /** Carried from sign-up, already checked by the page. */
  initialRole: SignUpRole | null;
  classCode: string | null;
  next: string | null;
  /** An invitation decides the role on its own page, so no choice is shown. */
  askRole: boolean;
}

const INITIAL: FinishSignUpState = { status: "idle" };
const CHOICE =
  "tap-target flex cursor-pointer items-center gap-3 rounded-sm border border-line-field bg-surface-1 px-3.5 py-3 text-base text-ink-1 transition-colors duration-fast hover:border-ink-2 has-checked:border-accent has-checked:bg-accent-soft";

const ROLES: readonly { value: SignUpRole; label: string }[] = [
  { value: "teacher", label: "I teach" },
  { value: "student", label: "I am a student" },
];

/**
 * The completion step after Continue with Google (#710): the role (unless an invitation settles
 * it), the name, and the same consent line every form that makes an account carries. Creating the
 * account is the agreement, as on sign-up.
 */
export function FinishSignUpForm({
  action,
  defaultName,
  initialRole,
  classCode,
  next,
  askRole,
}: FinishSignUpFormProps) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const [role, setRole] = useState<SignUpRole | null>(initialRole);
  const roleRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const errorId = `${id}-error`;
  const error = state.status === "error" ? state : null;

  useEffect(() => {
    if (state.status !== "error") return;
    if (state.field === "role") roleRef.current?.focus();
    if (state.field === "displayName") nameRef.current?.focus();
  }, [state]);

  return (
    <form action={formAction} className="flex flex-col gap-5">
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {classCode ? <input type="hidden" name="code" value={classCode} /> : null}
      {askRole ? (
        <fieldset
          className="flex flex-col gap-2"
          aria-describedby={error?.field === "role" ? errorId : undefined}
        >
          <legend className="mb-2 text-sm font-medium text-ink-1">Which are you?</legend>
          {ROLES.map((option, index) => (
            <label key={option.value} className={CHOICE}>
              <input
                ref={index === 0 ? roleRef : undefined}
                type="radio"
                name="role"
                value={option.value}
                required
                checked={role === option.value}
                onChange={() => setRole(option.value)}
                className="size-5 shrink-0 accent-accent"
              />
              <span className="font-medium">{option.label}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <DisplayNameField
        id={`${id}-name`}
        defaultValue={defaultName}
        inputRef={nameRef}
        invalid={error?.field === "displayName"}
        errorId={error?.field === "displayName" ? errorId : undefined}
      />
      {error ? <FormError id={errorId}>{error.error}</FormError> : null}
      <Button
        type="submit"
        variant="primary"
        size="lg"
        block
        disabled={pending}
        aria-disabled={pending}
      >
        {pending ? "Creating your account…" : "Create account"}
      </Button>
      <SignUpConsent />
    </form>
  );
}
