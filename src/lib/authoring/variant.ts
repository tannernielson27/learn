/**
 * Write a variant (#623, ADR 0018): what the question page, the Server Action and the drafting
 * call agree on. Pure, and safe on either side: no prompt, no key and no call, only which types a
 * variant can be written for, the sentences a teacher reads, the "Drafted with AI" marks a new
 * variant carries, and how close its stem is to the original's.
 */

import type { ItemType } from "@/lib/ngn/labels";
import { DRAFTED_GENERAL, draftedElementPath } from "./rationaleSuggestion";

/**
 * The first slice (ADR 0018 decision 11): multiple choice, select all that apply and select N
 * (both `multiple_response`), both matrix types and the three drop-down types.
 */
export const VARIANT_TYPES = [
  "multiple_choice",
  "multiple_response",
  "matrix_multiple_choice",
  "matrix_multiple_response",
  "dropdown_cloze",
  "dropdown_rationale",
  "dropdown_table",
] as const satisfies readonly ItemType[];

export type VariantType = (typeof VARIANT_TYPES)[number];

export const isVariantType = (type: string): type is VariantType =>
  (VARIANT_TYPES as readonly string[]).includes(type);

/** One sentence for every way Write a variant is turned down. None of them creates anything. */
export const VARIANT_ERRORS = {
  notFound: "This question no longer exists.",
  off: "AI is off for this workspace.",
  capReached: "This month's AI allowance is used up.",
  rateLimited: "Try again in a few minutes.",
  unavailable: "Not available for this type yet.",
  caseStudyStep: "A case study step has no variant. Write a variant of a question on its own.",
  unconfirmed: "Confirm this question's answer key first, then write a variant of it.",
  noKey: "Mark a complete answer key and save the question, then write a variant.",
  failed: "The variant could not be written, so nothing was created. Try again.",
  notSaved: "The variant could not be saved, so nothing was created. Try again.",
} as const;

/** What the question page says about a variant and its original. */
export const VARIANT_WORDS = {
  write: "Write a variant",
  writing: "Writing a variant…",
  unconfirmed: "Answer key not confirmed",
  confirm: "Confirm answer key",
  confirming: "Confirming…",
  veryClose: "Very close to the original",
} as const;

/** The id of the Confirm answer key button, which the editor's problem list moves focus to. */
export const CONFIRM_KEY_BUTTON_ID = "confirm-answer-key";

/**
 * The marks a new variant carries (ADR 0018 rule 1 and decision 8): its question, its key and
 * each rationale it came with. The rationale paths are #622's, so they go as #622's do when the
 * teacher empties a box; the others stay, as `keptDraftedMarks` keeps any path it does not write.
 */
export function variantDraftedPaths(item: {
  rationale: { general?: { value: string }; perElement?: Record<string, unknown> };
}): string[] {
  const paths = ["stem", "content", "answerKey"];
  if (item.rationale.general?.value.trim()) paths.push(DRAFTED_GENERAL);
  for (const id of Object.keys(item.rationale.perElement ?? {})) {
    paths.push(draftedElementPath(id));
  }
  return paths.sort();
}

/** The share of a variant's stem found in its original's at or past which it is flagged. */
export const VERY_CLOSE_SHARE = 0.5;

/** Words of three or more in a row: long enough that a shared run is copied, not common words. */
const RUN = 3;

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const runsOf = (words: readonly string[], size: number): string[] =>
  words.length < size
    ? []
    : words.slice(0, words.length - size + 1).map((_, at) => words.slice(at, at + size).join(" "));

/**
 * How much of a variant's stem repeats its original's, from 0 to 1: the share of the variant's
 * runs of three words that the original also has (single words when a stem is shorter than a
 * run). Case, punctuation and markdown are read past.
 */
export function stemOverlap(variant: string, original: string): number {
  const mine = wordsOf(variant);
  const theirs = wordsOf(original);
  const size = Math.min(RUN, mine.length, theirs.length);
  if (size === 0) return 0;
  const own = runsOf(mine, size);
  const shared = new Set(runsOf(theirs, size));
  return own.filter((run) => shared.has(run)).length / own.length;
}

/** Whether a variant is flagged Very close to the original. A warning, never a refusal. */
export const isVeryClose = (variant: string, original: string): boolean =>
  stemOverlap(variant, original) >= VERY_CLOSE_SHARE;
