"use client";

import { useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { MENU_ITEM_CLASSES } from "@/components/ui/AccountMenu";
import { Button } from "@/components/ui/Button";
import { useAskToLeave } from "./LeaveGuard";
import { FieldError } from "./FieldError";

export type DuplicateState = { status: "idle" } | { status: "error"; error: string };

export interface DuplicateButtonProps {
  /** Makes the copy and opens it in its editor, or says why it could not. */
  action: (state: DuplicateState) => Promise<DuplicateState>;
  /** The button's name, e.g. "Duplicate item". */
  label: string;
  /** `menu`: a row in a More menu (the editor's, #563), the account menu's look; else a button. */
  appearance?: "button" | "menu";
  /** What the button says while the action runs, when it takes long enough to need saying. */
  pendingLabel?: string;
  /**
   * Why it cannot be done here, said when it is pressed, without calling the action: Write a
   * variant on a type it cannot write yet (#623) says "Not available for this type yet."
   */
  refusal?: string;
}

/** A row in a More menu: the account menu's rows, greyed while the copy is made. */
export const MENU_ROW_CLASSES = `${MENU_ITEM_CLASSES} disabled:cursor-not-allowed disabled:text-ink-2`;

const INITIAL: DuplicateState = { status: "idle" };

export function DuplicateButton({
  action,
  label,
  appearance = "button",
  pendingLabel,
  refusal,
}: DuplicateButtonProps) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  // Counted, so pressing again says it again (and moves focus to it again).
  const [refused, setRefused] = useState(0);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // Set once the author has agreed to discard unsaved work, so the resubmit is not asked again.
  const agreed = useRef(false);
  const askToLeave = useAskToLeave();

  // The copy is made from the saved version and opens in place of this page, so unsaved work on
  // the page would be lost: ask first, as a link out would.
  function submit(event: FormEvent<HTMLFormElement>) {
    if (refusal) {
      event.preventDefault();
      setRefused((count) => count + 1);
      return;
    }
    if (agreed.current) {
      agreed.current = false;
      return;
    }
    const stay = askToLeave(window.location.pathname, () => {
      agreed.current = true;
      formRef.current?.requestSubmit();
    });
    if (stay) event.preventDefault();
  }

  useEffect(() => {
    if (state.status === "error" || refused > 0) alertRef.current?.focus();
  }, [state, refused]);
  const error = refusal && refused > 0 ? refusal : state.status === "error" ? state.error : null;
  const shown = pending && pendingLabel ? pendingLabel : label;

  return (
    <form ref={formRef} action={formAction} onSubmit={submit} className="flex flex-col gap-2">
      {appearance === "menu" ? (
        <button type="submit" disabled={pending} className={MENU_ROW_CLASSES}>
          {shown}
        </button>
      ) : (
        <div>
          <Button type="submit" size="sm" disabled={pending}>
            {shown}
          </Button>
        </div>
      )}
      {error ? (
        <FieldError ref={alertRef} role="alert" tabIndex={-1}>
          {error}
        </FieldError>
      ) : null}
    </form>
  );
}
