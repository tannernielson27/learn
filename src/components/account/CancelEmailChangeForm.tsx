"use client";

import { useActionState } from "react";
import { FormError } from "@/components/auth/FormError";
import { Button } from "@/components/ui/Button";

export type CancelEmailChangeState =
  { status: "idle" } | { status: "cancelled" } | { status: "error"; error: string };

export interface CancelEmailChangeFormProps {
  /** `cancelPendingEmailChange`. */
  action: (state: CancelEmailChangeState) => Promise<CancelEmailChangeState>;
}

const INITIAL: CancelEmailChangeState = { status: "idle" };

/** Cancel on a change waiting for its links (#704): both links stop working. */
export function CancelEmailChangeForm({ action }: CancelEmailChangeFormProps) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  return (
    <form action={formAction} className="flex flex-col items-start gap-3">
      {state.status === "error" ? <FormError>{state.error}</FormError> : null}
      <Button type="submit" variant="secondary" disabled={pending} aria-disabled={pending}>
        {pending ? "Cancelling…" : "Cancel the change"}
      </Button>
    </form>
  );
}
