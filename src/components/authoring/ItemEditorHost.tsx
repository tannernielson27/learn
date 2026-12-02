"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import type { SuggestRationaleResult } from "@/lib/authoring/rationaleSuggestion";
import type { EhrRecord } from "@/lib/ngn/schemas";

/** Where an editor is open: on its own page, or as a step of a case study. */
export interface ItemEditorHost {
  /** Inside a case study the case study owns the record, so an item offers none of its own. */
  inCaseStudy: boolean;
  /** The case study's record, previewed with the item as a student reads it. */
  record?: EhrRecord | null;
  /** Told whenever the editor gains or loses unsaved changes, so leaving can ask first. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Told whenever a save or publish starts or ends, so nothing replaces the editor mid-request. */
  onBusyChange?: (busy: boolean) => void;
  /** Told when a step has just been started, so focus can stay with the step it replaced. */
  onStepStarted?: () => void;
  /**
   * The saved draft, when the editor opens on something else (a restored version), so what it
   * opened with counts as unsaved changes. Read once, when the editor mounts.
   */
  savedValues?: unknown;
  /**
   * The item is published, so saving a draft would take it out of live sessions, assignments and
   * practice. A standalone item's page says, and so does a case study's step (#413).
   */
  published?: boolean;
  /** Told when a save makes the item a draft, or a publish makes it published. */
  onPublishedChange?: (published: boolean) => void;
  /**
   * The editor saves back to where it came from and publishes nothing: one Save button, no
   * Publish. A staged AI import question (#347) is fixed this way before it is imported.
   */
  saveOnly?: boolean;
  /**
   * A second button beside a Save-only editor's Save (#593): it saves, and once the save has
   * succeeded it goes on, to the next staged question that needs attention.
   */
  saveAndGo?: { label: string; go: () => void };
  /**
   * The rarer actions on the question (Duplicate, Archive), for the editor's More menu beside
   * Publish (#563). A standalone question's page passes them; a case study's step has none.
   */
  more?: ReactNode;
  /**
   * AI drafting on this question (#622, ADR 0018). `drafted` is the "Drafted with AI" marks it
   * was saved with; `suggest` is the Server Action bound to the question, present only when
   * drafting is on. Set by `ItemEditorLoader` from its own props, never by a Save-only host.
   */
  ai?: {
    drafted: readonly string[];
    suggest?: () => Promise<SuggestRationaleResult>;
  };
  /**
   * A variant whose key the AI wrote and the teacher has not confirmed (#623, ADR 0018 rule 3):
   * Publish lists it as a problem and stays off, and Suggest a rationale is not offered (decision
   * 9). The page reads it from the row; the server checks it again on Publish.
   */
  keyUnconfirmed?: boolean;
}

const STANDALONE: ItemEditorHost = { inCaseStudy: false };

export const ItemEditorHostContext = createContext<ItemEditorHost>(STANDALONE);

export function useItemEditorHost(): ItemEditorHost {
  return useContext(ItemEditorHostContext);
}

/** Reports an editor's unsaved state to its host, and clears it when the editor goes away. */
export function useReportDirty(dirty: boolean): void {
  const { onDirtyChange } = useItemEditorHost();
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
}
