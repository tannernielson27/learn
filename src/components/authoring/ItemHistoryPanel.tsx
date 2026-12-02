"use client";
// The History panel once opened (#5 in docs/perf-audit.md). It is its own chunk, loaded by
// ItemHistory with next/dynamic when the author first opens History, so the question player,
// scoring and the version checks stay out of the editor page's first load.

import { ItemPlayer } from "@/components/question/ItemPlayer";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { HISTORY_LIMIT, NO_CHANGES } from "@/lib/authoring/versionHistory";
import { scoreInProcess } from "@/lib/ngn/submit";
import type { HistoryEntry } from "./historyEntries";
import type { RestorableEntry } from "./ItemHistory";

export interface ItemHistoryPanelProps {
  /** The id prefix ItemHistory's controls point at. */
  ids: string;
  entries: readonly HistoryEntry[];
  truncated: boolean;
  loadFailed: boolean;
  dirty: boolean;
  busy: boolean;
  selected: number | null;
  onSelect: (version: number) => void;
  confirming: boolean;
  onConfirming: (confirming: boolean) => void;
  /** Keep editing: closes the confirmation and hands focus back to Restore as draft. */
  onKeepEditing: () => void;
  restore: (entry: RestorableEntry) => void;
}

export function ItemHistoryPanel({
  ids,
  entries,
  truncated,
  loadFailed,
  dirty,
  busy,
  selected,
  onSelect,
  confirming,
  onConfirming,
  onKeepEditing,
  restore,
}: ItemHistoryPanelProps) {
  const entry = entries.find((candidate) => candidate.version === selected);

  return (
    <div className="mt-3 flex flex-col gap-4">
      {loadFailed ? (
        <p className="text-sm text-ink-2">
          The history could not be loaded. Reload the page to try again.
        </p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-ink-2">Nothing published yet.</p>
      ) : (
        <>
          <ul aria-label="Published versions" className="flex flex-wrap gap-2">
            {entries.map((candidate) => (
              <li key={candidate.version}>
                <button
                  type="button"
                  aria-pressed={candidate.version === selected}
                  onClick={() => {
                    onSelect(candidate.version);
                    onConfirming(false);
                  }}
                  className="tap-target flex flex-col items-start rounded-sm border border-field-border bg-surface-1 px-3 py-2 text-left hover:bg-surface-2 aria-pressed:border-accent aria-pressed:bg-accent-soft"
                >
                  <span className="text-sm font-medium text-ink-1">
                    Version {candidate.version}
                  </span>{" "}
                  <span className="text-xs text-ink-2">{candidate.published}</span>
                  {candidate.draftedWithAi ? (
                    <span className="text-xs text-ink-2">Drafted with AI</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
          {truncated ? (
            <p className="text-sm text-ink-2">Showing the latest {HISTORY_LIMIT} versions.</p>
          ) : null}
        </>
      )}

      {entry ? (
        <section
          aria-labelledby={`${ids}-version`}
          className="flex flex-col gap-4 rounded-sm border border-line bg-surface-1 p-4"
        >
          <h2 id={`${ids}-version`} className="text-sm font-medium text-ink-1">
            Version {entry.version}
          </h2>
          {entry.draftedWithAi ? (
            <p className="text-sm text-ink-1">
              <Badge>Drafted with AI</Badge>{" "}
              <span className="text-ink-2">Some of its rationale was drafted with AI.</span>
            </p>
          ) : null}

          <div>
            <p id={`${ids}-changes`} className="text-sm text-ink-2">
              Compared with the saved draft
            </p>
            {entry.changes.length === 0 ? (
              <p className="mt-1 text-sm text-ink-1">{NO_CHANGES}</p>
            ) : (
              <ul
                aria-labelledby={`${ids}-changes`}
                className="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm text-ink-1"
              >
                {entry.changes.map((change) => (
                  <li key={change}>{change}</li>
                ))}
              </ul>
            )}
          </div>

          {entry.ok ? (
            <>
              <section
                aria-label={`Version ${entry.version} preview`}
                className="min-w-0 rounded-sm border border-line bg-surface-0 p-4"
              >
                {/* Review mode: the question as a student reads it, with nothing to answer. */}
                <ItemPlayer
                  key={entry.version}
                  item={entry.item}
                  // Review mode has nothing to submit; the author's browser would score it
                  // if it ever did (ADR 0003, amended 2026-09-13).
                  submit={scoreInProcess(entry.item)}
                  initialMode="review"
                  label={`Version ${entry.version} question`}
                />
              </section>

              {confirming ? (
                <div className="flex flex-col gap-3">
                  <p className="text-sm text-ink-1">
                    Your unsaved changes will be replaced by version {entry.version}.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      aria-disabled={busy}
                      onClick={() => {
                        if (!busy) restore(entry);
                      }}
                    >
                      Replace my changes
                    </Button>
                    <Button size="sm" variant="ghost" onClick={onKeepEditing}>
                      Keep editing
                    </Button>
                  </div>
                </div>
              ) : (
                <div>
                  <Button
                    id={`${ids}-restore`}
                    size="sm"
                    aria-disabled={busy}
                    aria-describedby={busy ? `${ids}-busy` : undefined}
                    onClick={() => {
                      if (busy) return;
                      if (dirty) onConfirming(true);
                      else restore(entry);
                    }}
                  >
                    Restore as draft
                  </Button>
                  {busy ? (
                    <p id={`${ids}-busy`} className="mt-2 text-sm text-ink-2">
                      Wait for the save to finish, then restore.
                    </p>
                  ) : null}
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-ink-1">{entry.reason}</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
