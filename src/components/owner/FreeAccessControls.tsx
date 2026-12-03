"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import {
  FREE_ACCESS_IDLE,
  FREE_ACCESS_WORDS,
  type FreeAccessActionKind,
  type FreeAccessState,
} from "@/lib/owner/freeAccessState";
import { FreeAccessDialog } from "./FreeAccessDialog";

export interface FreeAccessControlsProps {
  /** The buttons, in order (`freeAccessActionsFor` or `grantActionsFor`). */
  actions: readonly FreeAccessActionKind[];
  workspaceName: string;
  /** The founder's name, or their address. */
  name: string;
  /** The founder's account, for Give and Extend; empty when there is none. */
  profileId: string;
  /** The workspace's active grant, for Revoke. */
  grantId: string | null;
  /** `freeAccessAction`. */
  action: (state: FreeAccessState, formData: FormData) => Promise<FreeAccessState>;
}

/**
 * Free access buttons for one workspace (#689): on its founder's row on People, and on its line in
 * the Free access list. Each opens the access dialog; only the dialog's own confirm acts. The
 * answer is a sentence under the buttons, announced as it arrives. An answer that marks a field
 * keeps the dialog open with the field marked; any other answer closes it.
 */
export function FreeAccessControls({
  actions,
  workspaceName,
  name,
  profileId,
  grantId,
  action,
}: FreeAccessControlsProps) {
  const [open, setOpen] = useState<FreeAccessActionKind | null>(null);
  const [state, formAction, pending] = useActionState(action, FREE_ACCESS_IDLE);
  const [answered, setAnswered] = useState(state);
  const answerRef = useRef<HTMLDivElement>(null);
  const marked = state.status === "error" && state.field ? state : null;

  // The answer closes the dialog, once, as it arrives, unless it marks a field.
  if (answered !== state) {
    setAnswered(state);
    if (!(state.status === "error" && state.field)) setOpen(null);
  }
  useEffect(() => {
    if (state.status !== "idle" && !(state.status === "error" && state.field)) {
      answerRef.current?.focus();
    }
  }, [state]);

  if (actions.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      <div
        role="group"
        aria-label={`Free access for ${workspaceName}`}
        className="flex flex-wrap gap-2"
      >
        {actions.map((kind) => (
          <Button key={kind} size="sm" variant="secondary" onClick={() => setOpen(kind)}>
            {FREE_ACCESS_WORDS[kind].button}
          </Button>
        ))}
      </div>

      {state.status !== "idle" && !marked ? (
        <Notice
          ref={answerRef}
          tabIndex={-1}
          role={state.status === "error" ? "alert" : "status"}
          className="outline-none"
        >
          <span className="break-words">{state.message}</span>
        </Notice>
      ) : null}

      <FreeAccessDialog
        action={open}
        workspaceName={workspaceName}
        name={name}
        profileId={profileId}
        grantId={grantId}
        error={
          marked?.field && marked.action === open
            ? { field: marked.field, message: marked.message }
            : null
        }
        busy={pending}
        onSubmit={(data) => startTransition(() => formAction(data))}
        onCancel={() => setOpen(null)}
      />
    </div>
  );
}
