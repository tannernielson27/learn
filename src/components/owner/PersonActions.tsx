"use client";

import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Notice } from "@/components/ui/Notice";
import {
  PERSON_ACTION_IDLE,
  PERSON_ACTION_WORDS,
  actionsFor,
  type PersonActionKind,
  type PersonActionState,
  type PersonHistoryState,
  type PersonSummary,
} from "@/lib/owner/personActionState";
import { PersonHistory } from "./PersonHistory";

export interface PersonActionsProps {
  person: PersonSummary;
  /** `personAction`: posts `action`, `profile_id` and, for Resend invite, `destination`. */
  action: (state: PersonActionState, formData: FormData) => Promise<PersonActionState>;
  /** `personHistoryAction`, for the History panel. */
  historyAction: (profileId: string) => Promise<PersonHistoryState>;
}

/**
 * One person's actions on the People page (#688), under their row. Actions opens the list; each
 * button opens a confirm step that says what it does, and only the confirm step's own button acts.
 * Cancel, the close button and Escape leave everything as it was. The answer is a sentence under
 * the buttons, announced as it arrives. History opens the person's emails and audit events.
 */
export function PersonActions({ person, action, historyAction }: PersonActionsProps) {
  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirming, setConfirming] = useState<PersonActionKind | null>(null);
  const [state, formAction, pending] = useActionState(action, PERSON_ACTION_IDLE);
  const [answered, setAnswered] = useState(state);
  const panelId = useId();
  const answerRef = useRef<HTMLDivElement>(null);

  // The answer closes the confirm step, once, as it arrives.
  if (answered !== state) {
    setAnswered(state);
    setConfirming(null);
  }
  useEffect(() => {
    if (state.status !== "idle") answerRef.current?.focus();
  }, [state]);

  const available = actionsFor(person);

  function confirm() {
    if (!confirming || pending) return;
    const data = new FormData();
    data.set("action", confirming);
    data.set("profile_id", person.profileId);
    if (confirming === "resend_invite") {
      data.set(
        "destination",
        person.inSharedWorkspace ? "shared_workspace_teacher" : "own_workspace_free",
      );
    }
    startTransition(() => formAction(data));
  }

  const words = confirming ? PERSON_ACTION_WORDS[confirming] : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={open}
          aria-controls={`${panelId}-actions`}
          aria-label={`Actions for ${person.name}`}
          onClick={() => setOpen((value) => !value)}
        >
          Actions
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={historyOpen}
          aria-controls={`${panelId}-history`}
          aria-label={`History for ${person.name}`}
          onClick={() => setHistoryOpen((value) => !value)}
        >
          History
        </Button>
      </div>

      {open ? (
        <div
          id={`${panelId}-actions`}
          role="group"
          aria-label={`Actions for ${person.name}`}
          className="motion-enter flex flex-wrap gap-2"
        >
          {available.map((kind) => (
            <Button key={kind} size="sm" variant="secondary" onClick={() => setConfirming(kind)}>
              {PERSON_ACTION_WORDS[kind].button}
            </Button>
          ))}
        </div>
      ) : null}

      {state.status !== "idle" ? (
        <Notice
          ref={answerRef}
          tabIndex={-1}
          role={state.status === "error" ? "alert" : "status"}
          className="outline-none"
        >
          <span className="break-words">{state.message}</span>
        </Notice>
      ) : null}

      {historyOpen ? (
        <div id={`${panelId}-history`}>
          <PersonHistory profileId={person.profileId} name={person.name} load={historyAction} />
        </div>
      ) : null}

      <ConfirmDialog
        open={confirming !== null}
        title={words && confirming ? words.title(person) : ""}
        description={words ? words.description(person) : undefined}
        confirmLabel={words?.confirm ?? ""}
        onConfirm={confirm}
        onCancel={() => {
          if (!pending) setConfirming(null);
        }}
        busy={pending}
      />
    </div>
  );
}
