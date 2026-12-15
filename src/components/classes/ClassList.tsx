import Link from "next/link";
import { classPath } from "@/lib/classes/classes";
import { studentCountLabel } from "@/lib/classes/classOverview";
import type { ClassSummary } from "@/lib/supabase/classes";
import { EmptyState, type EmptyStateAction } from "@/components/ui/EmptyState";
import { NO_EMPTY_PREFETCH } from "@/components/ui/linkPrefetch";

export interface ClassListProps {
  classes: readonly ClassSummary[];
  /** With no classes yet: where one is made, on the page that lists them. */
  emptyAction?: EmptyStateAction;
}

export function ClassList({ classes, emptyAction }: ClassListProps) {
  if (classes.length === 0) {
    // Right under the Classes page's h1.
    return <EmptyState level={2} heading="No classes yet" action={emptyAction} />;
  }

  return (
    <ul aria-label="Classes" className="flex flex-col divide-y divide-line border-y border-line">
      {classes.map((entry) => (
        <li key={entry.id}>
          <Link
            prefetch={NO_EMPTY_PREFETCH}
            href={classPath(entry.id)}
            className="tap-target flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-2 py-3 transition-colors duration-fast hover:bg-surface-2"
          >
            <span className="font-medium text-ink-1">{entry.name}</span>
            <span className="text-sm text-ink-2">{studentCountLabel(entry.memberCount)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
