"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import type { PersonHistoryState } from "@/lib/owner/personActionState";

export interface PersonHistoryProps {
  profileId: string;
  name: string;
  /** `personHistoryAction`. */
  load: (profileId: string) => Promise<PersonHistoryState>;
  /** For tests; defaults to the viewer's own zone. */
  timeZone?: string;
}

/** A time in the viewer's own zone (or `timeZone`), with the zone named. */
export function historyTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

type Loaded = PersonHistoryState | { status: "loading" };

/**
 * A person's History on the People page (#688): every email the log has for them and every audit
 * event about them, newest first, as sentences, each with its time in the viewer's own zone. It
 * loads when opened, in the browser, so the zone is the viewer's and never the server's.
 */
export function PersonHistory({ profileId, name, load, timeZone }: PersonHistoryProps) {
  const [history, setHistory] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    load(profileId).then(
      (answer) => {
        if (current) setHistory(answer);
      },
      () => {
        if (current) {
          setHistory({ status: "error", message: "The history could not be loaded. Try again." });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [load, profileId, attempt]);

  if (history.status === "loading") {
    return (
      <p role="status" className="text-sm text-ink-2">
        Loading the history…
      </p>
    );
  }
  if (history.status === "error") {
    return (
      <Notice
        role="alert"
        action={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setHistory({ status: "loading" });
              setAttempt((count) => count + 1);
            }}
          >
            Try again
          </Button>
        }
      >
        {history.message}
      </Notice>
    );
  }
  if (history.entries.length === 0) {
    return (
      <p className="text-sm text-ink-2">Nothing has happened to {name}&rsquo;s account yet.</p>
    );
  }
  return (
    <ol
      aria-label={`History for ${name}`}
      className="flex flex-col gap-2 border-l border-line pl-3"
    >
      {history.entries.map((entry, index) => (
        <li key={`${entry.at}-${index}`} className="flex min-w-0 flex-col text-sm">
          <time dateTime={entry.at} className="font-mono text-ink-2">
            {historyTime(entry.at, timeZone)}
          </time>
          <span className="break-words text-ink-1">{entry.text}</span>
        </li>
      ))}
    </ol>
  );
}
