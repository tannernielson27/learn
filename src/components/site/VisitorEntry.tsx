"use client";

import { createContext, use, useEffect, useState, type ReactNode } from "react";
import {
  LANDING_ENTRY_PATH,
  VISITOR_ENTRY,
  parseLandingEntry,
  type LandingEntry,
} from "@/lib/auth/landing";
import { looksSignedIn } from "@/lib/auth/sessionCookie";

/** Outside a provider every reader gets the visitor's entry, as a page that reads no session. */
const EntryContext = createContext<LandingEntry>(VISITOR_ENTRY);

export interface VisitorEntryProviderProps {
  /** What to draw first. The prerendered pages leave it out: the visitor's entry. */
  initial?: LandingEntry;
  children: ReactNode;
}

/**
 * The landing and pricing pages' first link, decided in the browser (2026-12 compute pass). Both
 * pages are prerendered for a visitor, so a visitor and a crawler cost no function call and no
 * proxy call. After hydration, a browser that holds a Supabase session cookie asks
 * `/api/landing-entry` once and swaps in the signed-in visitor's own home, the same label and
 * destination the server-rendered page gave them. Until it answers, and if it fails, the visitor's
 * entry stays (owner-approved: a signed-in visitor sees it for a moment).
 */
export function VisitorEntryProvider({
  initial = VISITOR_ENTRY,
  children,
}: VisitorEntryProviderProps) {
  const [entry, setEntry] = useState(initial);

  useEffect(() => {
    if (!looksSignedIn(document.cookie)) return;
    const controller = new AbortController();
    fetch(LANDING_ENTRY_PATH, { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        const found = parseLandingEntry(body);
        if (found) setEntry(found);
      })
      .catch(() => {
        // Aborted on unmount, or the network failed: the visitor's entry stands.
      });
    return () => controller.abort();
  }, []);

  return <EntryContext value={entry}>{children}</EntryContext>;
}

/** The entry for whoever is looking, as far as the nearest provider knows. */
export function useVisitorEntry(): LandingEntry {
  return use(EntryContext);
}

/** Its children only while the entry is the visitor's: the site header's Sign in. */
export function SignedOutOnly({ children }: { children: ReactNode }) {
  return useVisitorEntry().also ? children : null;
}
