"use client";

import Link from "next/link";
import { useVisitorEntry } from "@/components/site/VisitorEntry";

export interface LandingEntryLinksProps {
  primaryClassName: string;
  secondaryClassName: string;
}

/**
 * The landing page's first link, and Sign in beside it for a visitor (#264, #366). The one part
 * of the page that differs for a signed-in visitor, so the only part drawn in the browser
 * (`VisitorEntryProvider`, 2026-12 compute pass).
 */
export function LandingEntryLinks({
  primaryClassName,
  secondaryClassName,
}: LandingEntryLinksProps) {
  const entry = useVisitorEntry();
  return (
    <>
      <Link href={entry.href} className={primaryClassName}>
        {entry.label}
      </Link>
      {entry.also ? (
        <Link href={entry.also.href} className={secondaryClassName}>
          {entry.also.label}
        </Link>
      ) : null}
    </>
  );
}
