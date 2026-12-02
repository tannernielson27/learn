/**
 * Suggest a rationale (#622, ADR 0018): what the editor, the Server Action and the drafting call
 * agree on. Pure, and safe on either side: it holds no prompt, no key and no call, only which
 * rationale fields a question has, the paths its "Drafted with AI" marks use, and the sentences a
 * teacher reads.
 *
 * A mark is a path into the item, kept in the author-only `items.ai_drafted` column and copied to
 * `item_versions.ai_drafted` when the question is published (ADR 0018 decision 7). This feature
 * writes `rationale.general` and `rationale.perElement.<id>`; a variant (#623) may add others.
 */

import type { ItemType } from "@/lib/ngn/labels";

/** The general rationale's mark. */
export const DRAFTED_GENERAL = "rationale.general";

const ELEMENT_PREFIX = "rationale.perElement.";

/** The mark of one option's, row's, blank's or step's rationale. */
export const draftedElementPath = (id: string): string => `${ELEMENT_PREFIX}${id}`;

/** The shape every mark has, as the database's check constraint has it too. */
export const DRAFTED_PATH = /^[A-Za-z][A-Za-z0-9_.-]{0,199}$/;
export const MAX_DRAFTED_MARKS = 200;

/** The lists whose entries an editor gives a rationale each, by type. Other types edit none. */
const ELEMENT_LISTS: Partial<Record<ItemType, "options" | "rows" | "blanks" | "steps">> = {
  multiple_choice: "options",
  multiple_response: "options",
  matrix_multiple_choice: "rows",
  matrix_multiple_response: "rows",
  dropdown_cloze: "blanks",
  dropdown_rationale: "blanks",
  dragdrop_cloze: "blanks",
  dragdrop_rationale: "blanks",
  ordered_response: "steps",
};

const NAMES = { options: "Option", rows: "Row", blanks: "Blank", steps: "Step" } as const;

/** One rationale box of a question's form, with what it holds now. */
export interface RationaleField {
  /** `general`, or the element's id. */
  key: string;
  /** Its "Drafted with AI" mark. */
  path: string;
  /** The form field that holds it, as react-hook-form names it. */
  field: string;
  /** What the editor calls it: "Rationale", "Option B", "Row 2". */
  name: string;
  /** The element's own words (an option's text), for the model; empty for the general box. */
  about: string;
  /** The text in the box now. */
  text: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

const letter = (index: number) => String.fromCharCode(65 + index);

/**
 * Every rationale box of a form in the editor's order: the general one first, then one per
 * option, row, blank or step where the type's editor has them. Entries without an id are left
 * out, since a suggestion for them could not be matched back.
 */
export function rationaleFieldsOf(type: string, values: unknown): RationaleField[] {
  const form = isRecord(values) ? values : {};
  const general: RationaleField = {
    key: "general",
    path: DRAFTED_GENERAL,
    field: "rationaleGeneral",
    name: "Rationale",
    about: "",
    text: textOf(form.rationaleGeneral),
  };
  const list = ELEMENT_LISTS[type as ItemType];
  if (!list) return [general];
  const entries = Array.isArray(form[list]) ? (form[list] as unknown[]) : [];
  const elements = entries.flatMap((entry, index): RationaleField[] => {
    if (!isRecord(entry) || typeof entry.id !== "string" || entry.id === "") return [];
    const position = list === "options" ? letter(index) : String(index + 1);
    return [
      {
        key: entry.id,
        path: draftedElementPath(entry.id),
        field: `${list}.${index}.rationale`,
        name: `${NAMES[list]} ${position}`,
        about: textOf(entry.label),
        text: textOf(entry.rationale),
      },
    ];
  });
  return [general, ...elements];
}

/** A box a suggestion may fill: one with nothing in it but space. */
export const isEmptyField = (text: string): boolean => text.trim() === "";

interface RationaleLike {
  general?: { value?: unknown };
  perElement?: Record<string, { value?: unknown } | undefined>;
}

const hasText = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";

/**
 * The marks worth keeping for a question about to be saved: well formed, each once, and only for
 * a rationale that still has text. A mark stays when the teacher edits the text (ADR 0018 rule 4)
 * and goes when the box is emptied or its option removed. Anything not a list of paths keeps
 * nothing. Marks this feature does not write (a variant's, #623) pass through unchanged.
 */
export function keptDraftedMarks(marks: unknown, rationale: unknown): string[] {
  if (!Array.isArray(marks)) return [];
  const current: RationaleLike = isRecord(rationale) ? (rationale as RationaleLike) : {};
  const kept = new Set<string>();
  for (const mark of marks.slice(0, MAX_DRAFTED_MARKS)) {
    if (typeof mark !== "string" || !DRAFTED_PATH.test(mark)) continue;
    if (mark === DRAFTED_GENERAL) {
      if (hasText(current.general?.value)) kept.add(mark);
    } else if (mark.startsWith(ELEMENT_PREFIX)) {
      const id = mark.slice(ELEMENT_PREFIX.length);
      if (hasText(current.perElement?.[id]?.value)) kept.add(mark);
    } else if (!mark.startsWith("rationale.")) {
      kept.add(mark);
    }
  }
  return [...kept].sort();
}

/** What a suggestion request comes back with. Everything in it is plain text. */
export type SuggestRationaleResult =
  | {
      status: "suggested";
      /** The general rationale, when its box was empty. */
      general: string | null;
      /** By element id, for the empty boxes only. */
      perElement: Record<string, string>;
    }
  /** The model could not explain the key as given; it wrote no rationale. */
  | { status: "note"; note: string }
  | { status: "refused"; error: string };

/** One sentence for every way a request is turned down. None of them changes the form. */
export const SUGGEST_ERRORS = {
  notFound: "This question no longer exists.",
  off: "AI is off for this workspace.",
  capReached: "This month's AI allowance is used up.",
  rateLimited: "Try again in a few minutes.",
  noKey: "Mark a complete answer key and save the question, then ask for a suggestion.",
  nothingEmpty: "Every rationale box already has text. A suggestion only fills an empty box.",
  failed: "The suggestion could not be written. Try again.",
  mismatch: "The suggestion did not match this question, so it is not shown. Try again.",
} as const;
