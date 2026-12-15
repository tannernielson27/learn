import Link from "next/link";
import { PRESS_CLASSES } from "@/components/ui/Button";
import { NEEDS_A_LOOK } from "@/lib/authoring/questionResults";
import { NO_EMPTY_PREFETCH } from "@/components/ui/linkPrefetch";

const CHIP = `tap-target inline-flex items-center gap-2 rounded-sm border px-3 text-sm ${PRESS_CLASSES}`;
const IDLE = "border-field-border bg-surface-1 text-ink-1 hover:bg-surface-2";
const CHOSEN = "border-accent bg-accent-soft font-medium text-accent-ink hover:bg-surface-2";

/**
 * The quiz page's Needs a look filter (#617): a link to the same view with `look=1` turned on, or
 * off when it is on, so the filter lives in the address, combines with the rest and works without
 * script. Drawn like a filter chip; `aria-current` says it is on.
 */
export function NeedsALookLink({ href, selected }: { href: string; selected: boolean }) {
  return (
    <Link
      prefetch={NO_EMPTY_PREFETCH}
      href={href}
      aria-current={selected ? "true" : undefined}
      className={`${CHIP} ${selected ? CHOSEN : IDLE}`}
    >
      {NEEDS_A_LOOK}
      {selected ? (
        <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3 shrink-0">
          <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.5" fill="none" />
        </svg>
      ) : null}
    </Link>
  );
}
