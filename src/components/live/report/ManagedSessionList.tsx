"use client";

import { MoreHorizontal } from "lucide-react";
import { memo, useCallback, useId, useMemo, useState, useTransition } from "react";
import {
  archiveSessionsAction,
  renameSessionAction,
  restoreSessionsAction,
} from "@/app/author/sessions/actions";
import { MENU_ITEM_CLASSES } from "@/components/ui/AccountMenu";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Icon } from "@/components/ui/Icon";
import { Notice } from "@/components/ui/Notice";
import { Popover } from "@/components/ui/Popover";
import type { SessionSummary } from "@/lib/supabase/sessionReport";
import { SESSION_TITLE_MAX } from "@/lib/supabase/sessionHousekeeping";
import { groupId, SessionRowLink } from "./SessionList";

export interface ManagedSessionGroup {
  label: string;
  sessions: SessionSummary[];
}

export interface ManagedSessionListProps {
  groups: readonly ManagedSessionGroup[];
  /** The signed-in teacher: only their own sessions can be renamed or archived. */
  viewerId: string;
  /** The list is the Archived view, so rows offer Restore instead of Archive. */
  archivedView: boolean;
}

/** What the last archive or restore did, with the way to take it back. */
interface Done {
  message: string;
  undo: { ids: string[]; archive: boolean } | null;
}

const count = (n: number) => (n === 1 ? "1 live session" : `${n} live sessions`);

/**
 * The Live sessions list with the teacher's housekeeping (#565): rename any session they ran,
 * archive an ended one (or several at once) out of the main list, and restore it from the
 * Archived view. Archiving is undone from the line it leaves rather than confirmed first: nothing
 * is lost, so a question before every archive would only be in the way. Deleting is not offered;
 * a session is the record of a class that happened.
 */
export function ManagedSessionList({ groups, viewerId, archivedView }: ManagedSessionListProps) {
  const [pending, startTransition] = useTransition();
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<SessionSummary | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Derived once per list, not per toggle: a toggle only changes `selected` (perf L5).
  const selectable = useMemo(
    () => groups.flatMap((group) => group.sessions).filter((s) => archivable(s, viewerId)),
    [groups, viewerId],
  );

  // Every handler a row gets is stable, so a toggle re-renders only the row it changed. The state
  // setters and `startTransition` are stable, so these need no dependencies but `archivedView`.
  /** Archive in the main list, restore in the Archived view; Undo does the other. */
  const changeArchive = useCallback((ids: string[], archive: boolean, offerUndo = true) => {
    setError(null);
    startTransition(async () => {
      const result = await (archive ? archiveSessionsAction(ids) : restoreSessionsAction(ids));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const n = result.count;
      setSelected(new Set());
      setSelecting(false);
      setDone({
        message: `${archive ? "Archived" : "Restored"} ${count(n)}.`,
        undo: offerUndo && n > 0 ? { ids, archive: !archive } : null,
      });
    });
  }, []);

  const toggle = useCallback(
    (id: string) =>
      setSelected((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  const archiveOne = useCallback(
    (id: string) => changeArchive([id], !archivedView),
    [changeArchive, archivedView],
  );

  return (
    <div className="flex flex-col gap-4">
      {selectable.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {selecting ? (
            <>
              <span className="text-sm text-ink-2" role="status">
                {selected.size === 0 ? "None selected" : `${selected.size} selected`}
              </span>
              <Button
                size="sm"
                variant="primary"
                disabled={selected.size === 0}
                busy={pending}
                onClick={() => changeArchive([...selected], !archivedView)}
              >
                {archivedView ? "Restore selected" : "Archive selected"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSelected(new Set(selectable.map((session) => session.id)))}
              >
                Select all {selectable.length}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSelecting(false);
                  setSelected(new Set());
                }}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={() => setSelecting(true)}>
              {archivedView ? "Select to restore" : "Select to archive"}
            </Button>
          )}
        </div>
      ) : null}

      {error !== null ? <Notice role="alert">{error}</Notice> : null}
      {done !== null ? (
        <div className="flex flex-wrap items-center gap-x-4 rounded-sm border border-line bg-surface-1 px-3 py-2">
          <p role="status" className="text-ink-1">
            {done.message}
          </p>
          {done.undo !== null ? (
            <Button
              size="sm"
              variant="ghost"
              busy={pending}
              onClick={() => {
                const { ids, archive } = done.undo!;
                changeArchive(ids, archive, false);
              }}
            >
              Undo
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-8">
        {groups.map((group) => (
          <section key={group.label} aria-labelledby={groupId(group.label)}>
            <h2 id={groupId(group.label)} className="mb-2 text-sm font-medium text-ink-2">
              {group.label}
            </h2>
            <ul
              aria-label={group.label}
              className="flex flex-col divide-y divide-line border-y border-line"
            >
              {group.sessions.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  viewerId={viewerId}
                  archivedView={archivedView}
                  selecting={selecting}
                  selected={selected.has(session.id)}
                  onToggle={toggle}
                  onRename={setRenaming}
                  onArchive={archiveOne}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

      <RenameDialog
        session={renaming}
        onClose={() => setRenaming(null)}
        onSaved={(title) => {
          setRenaming(null);
          setDone({ message: `Renamed to “${title}”.`, undo: null });
        }}
      />
    </div>
  );
}

const archivable = (session: SessionSummary, viewerId: string) =>
  session.hostId === viewerId && session.status === "ended";

/**
 * One row of the list, memoized on its own `selected` flag (perf L5): with up to 500 rows, each
 * with a Popover, a checkbox toggle used to re-render all of them.
 */
const SessionRow = memo(function SessionRow({
  session,
  viewerId,
  archivedView,
  selecting,
  selected,
  onToggle,
  onRename,
  onArchive,
}: {
  session: SessionSummary;
  viewerId: string;
  archivedView: boolean;
  selecting: boolean;
  selected: boolean;
  onToggle: (id: string) => void;
  onRename: (session: SessionSummary) => void;
  onArchive: (id: string) => void;
}) {
  const canArchive = archivable(session, viewerId);
  return (
    <li className="flex items-center gap-1">
      {selecting ? (
        canArchive ? (
          <label className="tap-target flex shrink-0 items-center justify-center px-2">
            <span className="sr-only">Select {session.title}</span>
            <input
              type="checkbox"
              className="size-5 accent-accent"
              checked={selected}
              onChange={() => onToggle(session.id)}
            />
          </label>
        ) : (
          // Keeps the titles lined up beside rows that can be selected.
          <span aria-hidden="true" className="w-11 shrink-0" />
        )
      ) : null}
      <SessionRowLink session={session} className="flex-1" />
      {!selecting && session.hostId === viewerId ? (
        <RowMenu
          sessionId={session.id}
          title={session.title}
          canArchive={canArchive}
          archivedView={archivedView}
          onRename={() => onRename(session)}
          onArchive={() => onArchive(session.id)}
        />
      ) : null}
    </li>
  );
});

/**
 * A row's own actions behind a "More actions" button (#563): the shared `Popover`, as the editor's
 * More menu is, on the browser's own popover. Its rows are plain buttons, not an ARIA menu, so Tab
 * moves through them as through any two buttons; Escape or a click elsewhere closes it and focus
 * goes back to the button. Choosing a row closes it first, so the rename dialog opens over a page
 * with nothing else open.
 */
function RowMenu({
  sessionId,
  title,
  canArchive,
  archivedView,
  onRename,
  onArchive,
}: {
  sessionId: string;
  title: string;
  canArchive: boolean;
  archivedView: boolean;
  onRename: () => void;
  onArchive: () => void;
}) {
  // A session id is a UUID, so the panel's id is a valid CSS name for its anchor.
  const id = `session-actions-${sessionId}`;
  const choose = (action: () => void) => {
    document.getElementById(id)?.hidePopover?.();
    action();
  };

  return (
    <div className="shrink-0">
      <Popover
        id={id}
        width="sm"
        accessibleName={`More actions for ${title}`}
        label={<Icon icon={MoreHorizontal} />}
        buttonClassName="tap-target inline-flex items-center justify-center rounded-sm text-ink-2 hover:bg-surface-2 hover:text-ink-1"
      >
        <div className="flex flex-col gap-1">
          <button type="button" onClick={() => choose(onRename)} className={MENU_ITEM_CLASSES}>
            Rename
          </button>
          {canArchive ? (
            <button type="button" onClick={() => choose(onArchive)} className={MENU_ITEM_CLASSES}>
              {archivedView ? "Restore" : "Archive"}
            </button>
          ) : null}
        </div>
      </Popover>
    </div>
  );
}

/** Renames one session; shared by the list's row menu and the report page. */
export function RenameDialog({
  session,
  onClose,
  onSaved,
}: {
  session: Pick<SessionSummary, "id" | "title"> | null;
  onClose: () => void;
  onSaved: (title: string) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const formId = useId();

  return (
    <Dialog
      open={session !== null}
      onClose={() => {
        setError(null);
        onClose();
      }}
      title="Rename live session"
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" busy={pending}>
            Save
          </Button>
        </>
      }
    >
      {session !== null ? (
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            const title = String(new FormData(event.currentTarget).get("title") ?? "");
            setError(null);
            startTransition(async () => {
              const result = await renameSessionAction(session.id, title);
              if (result.ok) onSaved(title.trim().replace(/\s+/g, " "));
              else setError(result.error);
            });
          }}
        >
          <Field
            key={session.id}
            label="Name"
            name="title"
            defaultValue={session.title}
            maxLength={SESSION_TITLE_MAX}
            required
            autoComplete="off"
            error={error ?? undefined}
          />
        </form>
      ) : null}
    </Dialog>
  );
}
