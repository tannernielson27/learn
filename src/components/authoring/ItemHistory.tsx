"use client";

import dynamic from "next/dynamic";
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/Button";
import type { HistoryEntry } from "./historyEntries";
import type { ItemHistoryPanelProps } from "./ItemHistoryPanel";

/** What a screen reader hears while the opened panel's chunk loads. */
export const HISTORY_LOADING = "Loading the history";

/** Shown in the panel's place when its chunk could not load. */
export const HISTORY_FAILED = "History could not load.";

/**
 * Still, with no shimmer, and the height of one row of version buttons (py-2, a text-sm and a
 * text-xs line, a 1px border), so the editor below moves once at most when the list arrives. A
 * polite status, so opening History says why nothing is there yet.
 */
export function HistoryLoading() {
  return (
    <div role="status" className="mt-3 min-h-[3.375rem]">
      <span className="sr-only">{HISTORY_LOADING}</span>
    </div>
  );
}

// The opened panel brings the question player, scoring and the version checks. History starts
// closed, so they load when the author first opens it rather than with the editor page.
const ItemHistoryPanel = dynamic(
  () => import("./ItemHistoryPanel").then((module) => module.ItemHistoryPanel),
  { ssr: false, loading: () => <HistoryLoading /> },
);

/*
 * The same import again, for a retry after the chunk failed. `next/dynamic` is `React.lazy`, which
 * keeps a rejected load for the life of the page, so remounting it would rethrow without fetching.
 * After a failure the panel is swapped for a fresh `React.lazy` over a new `import()`, as
 * withLoadRecovery does for question renderers (RendererRecovery.tsx).
 */
let Panel: ComponentType<ItemHistoryPanelProps> = ItemHistoryPanel;
function retryPanel() {
  Panel = lazy(() =>
    import("./ItemHistoryPanel").then((module) => ({ default: module.ItemHistoryPanel })),
  );
}

/**
 * Holds a failed panel load to the History area, so the editor below stays mounted with its unsaved
 * changes. Reset by remounting (its key). Nothing about the error is shown, since its message can
 * name a chunk URL, and nothing is logged: React already reports caught errors.
 */
class PanelBoundary extends Component<
  { onError: () => void; onRetry: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-ink-1">
          {HISTORY_FAILED}
        </p>
        <Button size="sm" variant="ghost" onClick={this.props.onRetry}>
          Try again
        </Button>
      </div>
    );
  }
}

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
  const [retries, setRetries] = useState(0);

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
        // The panel's id is here, not on the panel, so aria-controls resolves while it loads or
        // after it failed.
        <div id={`${ids}-panel`}>
          <PanelBoundary
            key={retries}
            onError={retryPanel}
            onRetry={() => setRetries((count) => count + 1)}
          >
            <Suspense fallback={<HistoryLoading />}>
              <Panel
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
            </Suspense>
          </PanelBoundary>
        </div>
      ) : null}
    </section>
  );
}
