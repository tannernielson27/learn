"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { hasRenderer } from "@/components/question/rendered";
import { ITEM_TYPE_LABELS, ITEM_TYPES } from "@/lib/ngn/labels";
import { NO_EMPTY_PREFETCH } from "@/components/ui/linkPrefetch";

const FOUNDATIONS = [
  { href: "/gallery", label: "Overview" },
  { href: "/gallery/tokens", label: "Tokens" },
  { href: "/gallery/typography", label: "Typography" },
  { href: "/gallery/primitives", label: "Primitives" },
] as const;

/** Whole screens rather than parts: a record, a case study, an item that spans time points. */
const COMPOSITES = [
  { href: "/gallery/ehr", label: "EHR panel" },
  { href: "/gallery/case-study", label: "Case study" },
  { href: "/gallery/trend", label: "Trend item" },
  { href: "/gallery/live", label: "Fake room" },
] as const;

export function GalleryNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Gallery" className="px-3 pb-4 md:pb-8">
      <p className="eyebrow px-2 pt-2 pb-1">Foundations</p>
      <ul className="-m-1 flex gap-1 overflow-x-auto p-1 md:flex-col">
        {FOUNDATIONS.map((item) => {
          const active = pathname === item.href;
          return (
            <li key={item.href} className="shrink-0">
              <Link
                prefetch={NO_EMPTY_PREFETCH}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`tap-target flex items-center rounded-sm px-2 text-sm transition-colors duration-fast ${
                  active
                    ? "bg-accent-soft font-medium text-accent-ink"
                    : "text-ink-2 hover:bg-surface-2 hover:text-ink-1"
                }`}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="eyebrow px-2 pt-5 pb-1">Composites</p>
      <ul className="-m-1 flex gap-1 overflow-x-auto p-1 md:flex-col">
        {COMPOSITES.map((entry) => {
          const active = pathname === entry.href;
          return (
            <li key={entry.href} className="shrink-0">
              <Link
                prefetch={NO_EMPTY_PREFETCH}
                href={entry.href}
                aria-current={active ? "page" : undefined}
                className={`tap-target flex items-center rounded-sm px-2 text-sm whitespace-nowrap transition-colors duration-fast ${
                  active
                    ? "bg-accent-soft font-medium text-accent-ink"
                    : "text-ink-2 hover:bg-surface-2 hover:text-ink-1"
                }`}
              >
                {entry.label}
              </Link>
            </li>
          );
        })}
      </ul>

      <p className="eyebrow px-2 pt-5 pb-1">Item types</p>
      <ul className="-m-1 flex gap-1 overflow-x-auto p-1 md:flex-col">
        {ITEM_TYPES.map((type) => {
          const href = `/gallery/items/${type}`;
          const active = pathname === href;
          const ready = hasRenderer(type);
          return (
            <li key={type} className="shrink-0">
              <Link
                prefetch={NO_EMPTY_PREFETCH}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`tap-target flex items-center justify-between gap-2 rounded-sm px-2 text-sm transition-colors duration-fast ${
                  active
                    ? "bg-accent-soft font-medium text-accent-ink"
                    : "text-ink-2 hover:bg-surface-2 hover:text-ink-1"
                }`}
              >
                {/* One line in the phone's scrolling row; wraps in the sidebar at 768px and up. */}
                <span className="whitespace-nowrap md:whitespace-normal">
                  {ITEM_TYPE_LABELS[type]}
                </span>
                {/* Every type has a renderer now; the tag only marks a new type still being built. */}
                {ready ? null : (
                  <span className="shrink-0 rounded-sm bg-surface-2 px-1.5 font-mono text-xs">
                    soon
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
