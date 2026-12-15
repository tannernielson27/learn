import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { NO_QUESTIONS_YET, type BankEmptyContent } from "@/lib/authoring/bankEmpty";
import type { ItemSummary } from "@/lib/authoring/banks";
import { formatEdited } from "@/lib/authoring/format";
import { excerptSegments } from "@/lib/authoring/highlight";
import { tagLabels } from "@/lib/authoring/tagFilter";
import { ITEM_TYPE_LABELS, ITEM_TYPES, type ItemType } from "@/lib/ngn/labels";
import { ArchiveButton, type ArchiveButtonProps } from "./ArchiveButton";
import { ArchiveRowButton } from "./ArchiveRowButton";
import { Highlighted } from "./Highlighted";
import { SelectForMove } from "./SelectForMove";
import { NO_EMPTY_PREFETCH } from "@/components/ui/linkPrefetch";

export interface ItemListProps {
  items: readonly ItemSummary[];
  /** What an empty list says, under the page's Questions h2; defaults to the empty quiz's line. */
  empty?: BankEmptyContent;
  /** The id of a move form: each item gets a checkbox that joins it. Without one, no selection. */
  moveFormId?: string;
  /** In the Archived view: the restore action for an item, so each row offers Restore. */
  restoreAction?: (itemId: string) => ArchiveButtonProps["action"];
  /** The selection form a row's own Archive sends (#471); without one, no Archive. */
  archiveFormId?: string;
  /**
   * A question's results on its row (#617): its answers, its average and its flags, which the page
   * streams in. Without it, the rows carry none.
   */
  resultsFor?: (itemId: string) => ReactNode;
}

const STATUS_LABELS: Record<ItemSummary["status"], string> = {
  draft: "Draft",
  published: "Published",
  archived: "Archived",
};

function typeLabel(type: string): string {
  return (ITEM_TYPES as readonly string[]).includes(type)
    ? ITEM_TYPE_LABELS[type as ItemType]
    : type;
}

function TagChips({ labels }: { labels: readonly string[] }) {
  if (labels.length === 0) return null;
  return (
    <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
      {labels.map((label) => (
        <li
          key={label}
          className="rounded-sm border border-line bg-surface-1 px-1.5 py-0.5 text-xs text-ink-2"
        >
          {label}
        </li>
      ))}
    </ul>
  );
}

/** What a question with no text yet is called in the list and in its controls' names. */
const UNTITLED = "Untitled question";

export function ItemList({
  items,
  empty = NO_QUESTIONS_YET,
  moveFormId,
  restoreAction,
  archiveFormId,
  resultsFor,
}: ItemListProps) {
  if (items.length === 0) {
    // A search or a filter that hid everything says so in a line, with the way to clear it.
    if (empty.noResults) {
      return <EmptyState variant="no-results" heading={empty.heading} action={empty.action} />;
    }
    return <EmptyState level={3} {...empty} />;
  }

  return (
    <ul
      aria-label="Questions"
      className="flex flex-col divide-y divide-line rounded-md border border-line bg-surface-1"
    >
      {items.map((item) => (
        <li key={item.id} className="flex items-stretch">
          {moveFormId ? (
            <SelectForMove
              formId={moveFormId}
              name="item"
              value={item.id}
              label={`Select ${item.stemExcerpt || UNTITLED}`}
            />
          ) : null}
          <Link
            prefetch={NO_EMPTY_PREFETCH}
            href={`/author/items/${item.id}`}
            className="tap-target flex min-w-0 flex-1 flex-col gap-1 px-2 py-3 transition-colors duration-fast hover:bg-surface-2"
          >
            <span className={item.stemExcerpt ? "text-ink-1" : "text-ink-2 italic"}>
              {item.match?.stem ? (
                <Highlighted segments={excerptSegments(item.match.stem)} />
              ) : (
                item.stemExcerpt || UNTITLED
              )}
            </span>
            {item.match?.text ? (
              <span className="text-sm break-words text-ink-2">
                In the question: <Highlighted segments={item.match.text} />
              </span>
            ) : null}
            {item.match?.rationale ? (
              <span className="text-sm text-ink-2">Matched in the rationale</span>
            ) : null}
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
              <span>{typeLabel(item.type)}</span>
              {item.maxPoints !== null ? (
                <span>{item.maxPoints === 1 ? "1 point" : `${item.maxPoints} points`}</span>
              ) : null}
              <Badge tone={item.status === "draft" ? "accent" : "neutral"}>
                {STATUS_LABELS[item.status]}
              </Badge>
              <span>{formatEdited(item.updatedAt)}</span>
              {/* Counted on the server; the list never carries what the warnings are about. */}
              {item.warningCount > 0 ? (
                <span className="font-medium text-ink-1">
                  {item.warningCount === 1 ? "1 warning" : `${item.warningCount} warnings`}
                </span>
              ) : null}
            </span>
            <TagChips labels={tagLabels(item.cjmmStep, item.tags)} />
            {resultsFor ? resultsFor(item.id) : null}
          </Link>
          {/* Only a published item has a version to play, and the scorer only accepts those. */}
          {item.status === "published" ? (
            <Link
              prefetch={NO_EMPTY_PREFETCH}
              href={`/author/items/${item.id}/play`}
              aria-label={`Play ${item.stemExcerpt || UNTITLED}`}
              className="tap-target flex shrink-0 items-center px-4 text-sm font-medium text-accent-ink transition-colors duration-fast hover:bg-surface-2"
            >
              Play
            </Link>
          ) : null}
          {restoreAction ? (
            <div className="flex shrink-0 items-center px-2">
              <ArchiveButton
                action={restoreAction(item.id)}
                label="Restore"
                accessibleName={`Restore ${item.stemExcerpt || UNTITLED}`}
              />
            </div>
          ) : null}
          {archiveFormId ? (
            <ArchiveRowButton
              formId={archiveFormId}
              kind="item"
              id={item.id}
              name={item.stemExcerpt || UNTITLED}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
