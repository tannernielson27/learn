"use client";

import Link from "next/link";
import { memo, useId, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { fieldClasses } from "@/components/ui/fieldClasses";
import {
  STATUS_LABELS,
  editHref as editHrefOf,
  retypeChoices,
  type ReviewListEntry,
  type ReviewFilter,
  type ReviewStatus,
} from "@/lib/authoring/aiImportReview";
import type { AiImportFailure } from "@/lib/authoring/aiImportUpload";
import { ITEM_TYPE_LABELS } from "@/lib/ngn/labels";
import type { ItemType } from "@/lib/ngn/schemas";
import { AiImportCaseStudyActions } from "./AiImportCaseStudyActions";
import { UNEXPECTED } from "./AiImportDiscard";
import { AiImportEntryPreview } from "./AiImportEntryPreview";
import { AiImportSource } from "./AiImportSource";
import { FieldError } from "./FieldError";

export type EntryChange = Promise<
  | {
      ok: true;
      version: number;
      status: ReviewStatus;
      /** Other entries the change moved on a version (their duplicate flag changed). */
      changed?: { id: string; version: number }[];
    }
  | AiImportFailure
>;

export interface AiImportReviewEntryProps {
  entry: ReviewListEntry;
  /** "Question 3", or the case study's title. */
  heading: string;
  /**
   * The review's address (`/author/banks/…/ai-import/<batch>`) and its filter: the entry's edit
   * page (#347) and a case study step's (#593) are built from them, carrying the filter.
   */
  base: string;
  filter: ReviewFilter;
  /** #593: a case study's split, and its steps' edit links. Without it, a case study has neither. */
  onSplit?: (entry: ReviewListEntry, heading: string) => Promise<{ ok: true } | AiImportFailure>;
  /** The file the entry came from, named beside a PDF's pages. */
  fileName?: string;
  /** Each handler is told the card's heading, so one handler serves every card. */
  onDrop: (entry: ReviewListEntry, heading: string) => EntryChange;
  onRestore: (entry: ReviewListEntry, heading: string) => EntryChange;
  /** Reads the question again as `type`; resolves once the page has the new reading. */
  onRetype: (
    entry: ReviewListEntry,
    heading: string,
    type: ItemType,
  ) => Promise<{ ok: true } | AiImportFailure>;
}

/**
 * The status as a word, with a rule beside it: amber (the flag colour) for what needs the
 * teacher, neutral otherwise. Green and red stay for feedback (docs/04 §1), and colour is never
 * the only signal.
 */
const TONE: Record<ReviewStatus, string> = {
  ready: "border-line-strong",
  needs_answer: "border-flag",
  needs_fix: "border-flag",
  not_importable: "border-line-strong",
  dropped: "border-line",
};

type Pending = "drop" | "restore" | "retype" | null;

/** Whether two values of plain data (what the server sends) hold the same, all the way down. */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  // Anything but a plain object or array (a Date, say) is not looked into: it draws again.
  const plain = (value: object) =>
    Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype;
  if (!plain(a) || !plain(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  const recordA = a as Record<string, unknown>;
  const recordB = b as Record<string, unknown>;
  return keysA.every((key) => Object.hasOwn(recordB, key) && sameData(recordA[key], recordB[key]));
}

/**
 * Whether a card would draw the same. `router.refresh()` sends every entry again as a new object,
 * so the entry is compared by what it holds: every field, its preview included, since a
 * question's content is not trusted to change only with its version. Every other prop (the
 * heading, base, filter, file name and the handlers) must be the same value; the handlers keep
 * their identity in the review (`useCallback`), and a new one draws the card again.
 */
function sameCard(
  previous: Readonly<AiImportReviewEntryProps>,
  next: Readonly<AiImportReviewEntryProps>,
): boolean {
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const key of keys) {
    const name = key as keyof AiImportReviewEntryProps;
    const same =
      name === "entry"
        ? sameData(previous.entry, next.entry)
        : Object.is(previous[name], next[name]);
    if (!same) return false;
  }
  return true;
}

/**
 * One staged question or case study on the review screen (#346). Memoized by `sameCard`: each card
 * mounts a whole player, and a change on one card, or a refresh that changed nothing on it, must
 * not draw the batch again.
 */
export const AiImportReviewEntry = memo(function AiImportReviewEntry({
  entry,
  heading,
  base,
  filter,
  onSplit,
  fileName,
  onDrop,
  onRestore,
  onRetype,
}: AiImportReviewEntryProps) {
  const id = useId();
  const [showSource, setShowSource] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [note, setNote] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const choices = retypeChoices(entry);
  const [type, setType] = useState<ItemType | "">("");
  const dropped = entry.status === "dropped";
  // A case study is finished step by step below; a question with no NGN type has no editor.
  const editable = entry.kind === "item" && entry.type !== null && !dropped;
  const editHref = editHrefOf(base, entry.id, filter);
  const stepHref = (step: number) => editHrefOf(base, entry.id, filter, step);

  async function run(
    kind: Exclude<Pending, null>,
    work: () => Promise<{ ok: boolean } | AiImportFailure>,
    done: string,
  ) {
    setPending(kind);
    setNote(
      kind === "retype"
        ? { kind: "status", text: "Reading the question again. This can take a minute." }
        : null,
    );
    // #593: a request that fails outright rejects. Without this the card stayed disabled until
    // the page was reloaded, with nothing said.
    let result: { ok: boolean } | AiImportFailure;
    try {
      result = await work();
    } catch {
      result = { ok: false, code: "unavailable", message: UNEXPECTED };
    }
    setPending(null);
    if (result.ok && kind === "retype") setType("");
    setNote(
      result.ok
        ? { kind: "status", text: done }
        : { kind: "alert", text: (result as AiImportFailure).message },
    );
  }

  const typeLabel =
    entry.kind === "case_study"
      ? "Case study"
      : entry.type
        ? ITEM_TYPE_LABELS[entry.type]
        : "No NGN type";

  return (
    <article
      // The card's own address: Back from its editor returns here (`reviewHref`).
      id={`entry-${entry.id}`}
      aria-labelledby={`${id}-heading`}
      className={`flex scroll-mt-4 flex-col gap-4 border-l-4 bg-surface-1 py-4 pr-3 pl-4 ${TONE[entry.status]}`}
    >
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 id={`${id}-heading`} className="font-read text-xl break-words text-ink-1">
          {heading}
        </h3>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
          {typeLabel}
          <span aria-hidden="true">·</span>
          <Badge data-testid="entry-status">{STATUS_LABELS[entry.status]}</Badge>
        </p>
      </header>

      {entry.reasons.length > 0 ? (
        <ul
          aria-label="What to check"
          className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink-1"
        >
          {entry.reasons.map((reason, index) => (
            <li key={`${reason.code}-${index}`}>{reason.message}</li>
          ))}
        </ul>
      ) : null}

      {dropped ? (
        <p className="text-sm text-ink-2">Dropped.</p>
      ) : (
        <div className={`grid min-w-0 gap-4 ${showSource ? "lg:grid-cols-2" : ""}`}>
          <section aria-label={`${heading}, preview`} className="min-w-0">
            <Card padding="sm">
              <AiImportEntryPreview key={entry.version} preview={entry.preview} label={heading} />
            </Card>
          </section>
          {showSource ? (
            <section id={`${id}-source`} aria-label={`${heading}, source`} className="min-w-0">
              <Card padding="sm">
                <p className="eyebrow mb-2">From the document</p>
                <AiImportSource
                  text={entry.sourceExcerpt}
                  pages={entry.sourcePages}
                  fileName={fileName}
                  cut={entry.sourceCut}
                  moreHref={editable ? editHref : undefined}
                />
              </Card>
            </section>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {editable ? (
          <Link
            href={editHref}
            aria-label={`Edit ${heading}`}
            className={buttonClasses({ size: "sm" })}
          >
            Edit
          </Link>
        ) : null}
        {dropped ? null : (
          <Button
            size="sm"
            aria-expanded={showSource}
            aria-controls={showSource ? `${id}-source` : undefined}
            onClick={() => setShowSource((shown) => !shown)}
          >
            {showSource ? "Hide source" : "Show source"}
          </Button>
        )}
        {dropped ? (
          <Button
            size="sm"
            disabled={pending !== null}
            onClick={() =>
              run(
                "restore",
                () => onRestore(entry, heading),
                `Restored. ${heading} is back in the import.`,
              )
            }
          >
            Restore
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={pending !== null}
            onClick={() =>
              run("drop", () => onDrop(entry, heading), `Dropped. ${heading} will not be imported.`)
            }
          >
            Drop
          </Button>
        )}
      </div>

      {entry.kind === "case_study" && !dropped && onSplit ? (
        <AiImportCaseStudyActions
          entry={entry}
          heading={heading}
          stepHref={stepHref}
          onSplit={(one) => onSplit(one, heading)}
          disabled={pending !== null}
        />
      ) : null}

      {choices.length > 0 && !dropped ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (type === "" || pending !== null) return;
            void run(
              "retype",
              () => onRetype(entry, heading, type),
              `Read again as ${ITEM_TYPE_LABELS[type]}.`,
            );
          }}
        >
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm text-ink-1">
              Change type
              <select
                value={type}
                onChange={(event) => setType(event.target.value as ItemType | "")}
                disabled={pending !== null}
                aria-describedby={`${id}-cost`}
                className={fieldClasses("px-2 text-base")}
              >
                <option value="">Choose a type</option>
                {choices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" size="sm" disabled={type === "" || pending !== null}>
              Read again as this type
            </Button>
          </div>
          <p id={`${id}-cost`} className="text-sm text-ink-2">
            Claude reads this question again. It counts towards this month&apos;s AI import
            allowance.
          </p>
        </form>
      ) : null}

      {note?.kind === "alert" ? <FieldError role="alert">{note.text}</FieldError> : null}
      {note?.kind === "status" ? (
        <p role="status" className="text-sm text-ink-2">
          {note.text}
        </p>
      ) : null}
    </article>
  );
}, sameCard);
