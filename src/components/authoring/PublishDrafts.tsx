"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Notice } from "@/components/ui/Notice";
import {
  PUBLISH_ALL,
  publishConfirmTitle,
  type PublishDraftsState,
} from "@/lib/authoring/bulkPublish";

export type PublishDraftsAction = (
  state: PublishDraftsState,
  formData: FormData,
) => Promise<PublishDraftsState>;

const IDLE: PublishDraftsState = { status: "idle" };
const idle: PublishDraftsAction = async (state) => state;

function Refusals({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * Publishing many drafts at once from the quiz page: runs the action, and draws what happened,
 * focused when it arrives since the rows it is about change their badge. Dismissed outcomes stay
 * hidden until the next one.
 */
export function usePublishDrafts(action: PublishDraftsAction | undefined) {
  const [state, run, pending] = useActionState(action ?? idle, IDLE);
  const [hidden, setHidden] = useState<PublishDraftsState | null>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.status !== "idle") outcomeRef.current?.focus();
  }, [state]);

  function send(data: FormData) {
    startTransition(() => run(data));
  }

  const shown = state.status !== "idle" && state !== hidden;
  const outcome =
    !action || !shown ? null : state.status === "done" ? (
      <div ref={outcomeRef} role="status" tabIndex={-1} className="text-sm text-ink-1">
        <p>{state.message}</p>
        <Refusals lines={state.refusals} />
      </div>
    ) : state.status === "error" ? (
      <Notice ref={outcomeRef} role="alert" tabIndex={-1}>
        <p>{state.error}</p>
        <Refusals lines={state.refusals} />
      </Notice>
    ) : null;

  return {
    state,
    send,
    pending,
    outcome,
    dismiss: () => setHidden(state),
  };
}

export interface PublishAllDraftsProps {
  action: PublishDraftsAction;
  /** How many draft questions the quiz holds, said on the button and in the confirm. */
  drafts: number;
}

/**
 * The quiz page's Publish all drafts: asks first, naming how many, then publishes every draft
 * question in the quiz that is ready. One that is not stays a draft, and the outcome says why.
 */
export function PublishAllDrafts({ action, drafts }: PublishAllDraftsProps) {
  const { send, pending, outcome, dismiss } = usePublishDrafts(action);
  const [asking, setAsking] = useState(false);

  function confirm() {
    setAsking(false);
    const data = new FormData();
    data.set(PUBLISH_ALL, "1");
    send(data);
  }

  return (
    <>
      {drafts > 0 ? (
        <Button size="sm" onClick={() => setAsking(true)} busy={pending}>
          {drafts === 1 ? "Publish 1 draft" : `Publish all ${drafts} drafts`}
        </Button>
      ) : null}
      {outcome ? (
        <div className="flex w-full flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <div className="flex min-w-0 flex-col gap-1">{outcome}</div>
          <Button size="sm" variant="ghost" onClick={dismiss}>
            Dismiss
          </Button>
        </div>
      ) : null}
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={publishConfirmTitle(drafts)}
        description="Each one is checked as Publish in the editor checks it. A draft that is not ready stays a draft."
        actions={
          <>
            <Button variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={confirm}>
              Publish
            </Button>
          </>
        }
      />
    </>
  );
}
