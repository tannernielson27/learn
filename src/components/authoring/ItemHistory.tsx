"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import type { HistoryEntry } from "./historyEntries";

/** What a screen reader hears while the opened panel's chunk loads. */
export const HISTORY_LOADING = "Loading the history";

// The opened panel brings the question player, scoring and the version checks. History starts
// closed, so they load when the author first opens it rather than with the editor page.
const ItemHistoryPanel = dynamic(
  () => import("./ItemHistoryPanel").then((module) => module.ItemHistoryPanel),
  {
    ssr: false,
    // Still, with no shimmer, and the height of one row of version buttons (py-2, a text-sm and a
    // text-xs line, a 1px border), so the editor below moves once at most when the list arrives.
    loading: () => (
      <div aria-busy="true" className="mt-3 min-h-[3.375rem]">
        <span className="sr-only">{HISTORY_LOADING}</span>
      </div>
    ),
  },
);

export type RestorableEntry = Extract<HistoryEntry, { ok: true }>;

export interface ItemHistoryProps {
  /** Published versions, newest first. */
  entries: readonly HistoryEntry[];
  /** More versions exist than are listed. */
  truncated: boolean;
  /** The versions could not be read, which is not the same as there being none. */
  loadFailed?: boolean;
  /** The editor has unsaved changes, which restoring would replace. */
  dirty: boolean;
  /** A save or publish is in flight; restoring now would hide how it ended. */
  busy?: boolean;
  /** Loads a version into the editor as unsaved changes. Never writes anything. */
  onRestore: (entry: RestorableEntry) => void;
}

/**
 * An item's published versions: pick one to read it as a student would see it (read-only), see
 * what differs from the saved draft, and restore it into the editor. Snapshots carry the answer
 * key, so this panel only ever renders on the item's editor page.
 */
export function ItemHistory({
  entries,
  truncated,
  loadFailed = false,
  dirty,
  busy = false,
  onRestore,
}: ItemHistoryProps) {
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);

  // Cancelling the confirmation returns focus to the button that asked for it.
  const refocusRestore = useRef(false);
  useEffect(() => {
    if (!refocusRestore.current) return;
    refocusRestore.current = false;
    document.getElementById(`${ids}-restore`)?.focus();
  });

  function restore(target: RestorableEntry) {
    setConfirming(false);
    setOpen(false);
    onRestore(target);
  }

  return (
    <section aria-labelledby={`${ids}-toggle`} className="mb-6 border-b border-line pb-4">
      <Button
        id={`${ids}-toggle`}
        size="sm"
        variant="ghost"
        aria-expanded={open}
        aria-controls={`${ids}-panel`}
        onClick={() => setOpen((current) => !current)}
      >
        History
      </Button>

      {open ? (
        <ItemHistoryPanel
          ids={ids}
          entries={entries}
          truncated={truncated}
          loadFailed={loadFailed}
          dirty={dirty}
          busy={busy}
          selected={selected}
          onSelect={setSelected}
          confirming={confirming}
          onConfirming={setConfirming}
          onKeepEditing={() => {
            refocusRestore.current = true;
            setConfirming(false);
          }}
          restore={restore}
        />
      ) : null}
    </section>
  );
}
