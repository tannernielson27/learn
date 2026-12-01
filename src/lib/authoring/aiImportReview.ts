import type { StepAttention } from "@/lib/authoring/aiImportCaseStudy";
import { ITEM_TYPES, ITEM_TYPE_LABELS } from "@/lib/ngn/labels";
import type { AnyResponse, EhrRecord, ItemType } from "@/lib/ngn/schemas";
import type { KeylessItem, Reveal } from "@/lib/ngn/submit";

/**
 * The browser half of AI import's review screen (#346): what each entry's status means, the
 * filters, what blocks the import and how entries group by file.
 *
 * Imported by a Client Component, so it imports nothing from `src/lib/aiImport`
 * (`noClientAiImport.test.ts`). The server reads entries into `ReviewEntryView`s
 * (`src/lib/aiImport/review/read.ts`); a draft never leaves the server.
 */

export type ReviewStatus = "ready" | "needs_answer" | "needs_fix" | "not_importable" | "dropped";

export type ReviewFilter = "all" | ReviewStatus | "duplicate";

export interface ReviewReason {
  code: string;
  message: string;
}

export interface ReviewEntryView {
  id: string;
  /** For the version check: an update says which version it read. */
  version: number;
  /** `file order * 1000 + place in the file` (#343). */
  position: number;
  kind: "item" | "case_study";
  type: ItemType | null;
  status: ReviewStatus;
  reasons: ReviewReason[];
  /**
   * The question's whole part of a text document (#593), or its opening words for a PDF and for
   * a batch read before that.
   */
  sourceExcerpt: string;
  /** The list was sent only the start of a long source; the entry's edit page has all of it. */
  sourceCut?: boolean;
  /** For a PDF: the pages of the file it was read from. Null for a text source. */
  sourcePages?: { from: number; to: number } | null;
  /** The learn.v1 item or case study, with its key (a teacher of the workspace only); or null. */
  item: unknown;
  group: { title: string; step: number | null } | null;
}

/**
 * One question of a staged entry as its preview draws it, worked out on the server
 * (`aiImportPreview.ts`) so the review's bundle carries no schemas: a whole question split into
 * what the player holds, its key and the key as an answer (#467); one with no key yet as staged;
 * or nothing that can be drawn.
 */
export type PreviewQuestion =
  | { state: "keyed"; item: KeylessItem; key: Reveal; response: AnyResponse }
  | { state: "unkeyed"; item: Record<string, unknown> }
  | { state: "none" };

/** A staged entry's preview: a question, a case study's six steps and its record, or nothing. */
export type ReviewPreview =
  | { kind: "none" }
  | { kind: "item"; question: PreviewQuestion }
  | {
      kind: "case_study";
      /** The patient record, when it is whole; a step is still shown without it. */
      record: EhrRecord | null;
      steps: PreviewQuestion[];
    };

/**
 * An entry as the review list sends it: its preview and a case study's steps to finish worked
 * out on the server, in place of the staged item itself.
 */
/** What every entry carries, whether it is the staged item's view or the list's. */
export type ReviewEntryFields = Omit<ReviewEntryView, "item">;

export interface ReviewListEntry extends ReviewEntryFields {
  preview: ReviewPreview;
  /** A case study's steps a teacher can open to finish it (`stepsNeedingAttention`). */
  attention: StepAttention[];
  /** False when the staged item could not be built at all (it is null). */
  built: boolean;
}

/** Entries sit at `file order * POSITIONS_PER_FILE + place`; copied from `extractUnit.ts`. */
export const REVIEW_POSITIONS_PER_FILE = 1000;

export const REVIEW_FILTERS: readonly { value: ReviewFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "ready", label: "Ready" },
  { value: "needs_answer", label: "Needs an answer" },
  { value: "needs_fix", label: "Needs a fix" },
  { value: "not_importable", label: "Not importable" },
  { value: "duplicate", label: "Duplicate" },
  { value: "dropped", label: "Dropped" },
];

export const STATUS_LABELS: Record<ReviewStatus, string> = {
  ready: "Ready",
  needs_answer: "Needs an answer",
  needs_fix: "Needs a fix",
  not_importable: "Not importable",
  dropped: "Dropped",
};

/** Stored reasons are `code: message` (`formatReason` in `src/lib/aiImport/stage.ts`). */
export function readStoredReasons(stored: readonly string[]): ReviewReason[] {
  return stored.map((text) => {
    const at = text.indexOf(": ");
    return at < 0
      ? { code: "note", message: text }
      : { code: text.slice(0, at), message: text.slice(at + 2) };
  });
}

const hasReason = (reasons: readonly ReviewReason[], codes: readonly string[]) =>
  reasons.some((reason) => codes.includes(reason.code));

/** Flagged by `finishExtraction` as the same question as another; the teacher drops one. */
export const isDuplicate = (entry: Pick<ReviewEntryView, "reasons">): boolean =>
  hasReason(entry.reasons, ["duplicate"]);

/** The filter named in the address (`?show=`), or "all" for anything that is not one (#593). */
export function parseReviewFilter(value: unknown): ReviewFilter {
  const found = REVIEW_FILTERS.find((option) => option.value === value);
  return found ? found.value : "all";
}

/**
 * The review screen's address with its filter and, when given, the card to return to. Kept in
 * the address so Back from a question's editor lands on the same card under the same filter.
 */
export function reviewHref(base: string, filter: ReviewFilter, entryId?: string): string {
  const query = filter === "all" ? "" : `?show=${filter}`;
  return `${base}${query}${entryId ? `#entry-${entryId}` : ""}`;
}

/** An entry's edit page, carrying the filter so its way back keeps it; `step` for a case study's. */
export function editHref(
  base: string,
  entryId: string,
  filter: ReviewFilter,
  step?: number,
): string {
  const params = [
    ...(step !== undefined ? [`step=${step}`] : []),
    ...(filter !== "all" ? [`show=${filter}`] : []),
  ];
  return `${base}/${entryId}${params.length ? `?${params.join("&")}` : ""}`;
}

/** Needs an answer or a fix: what blocks the import until it is fixed or dropped. */
export const needsAttention = (entry: Pick<ReviewEntryView, "status">): boolean =>
  entry.status === "needs_answer" || entry.status === "needs_fix";

export function matchesFilter(entry: ReviewEntryFields, filter: ReviewFilter): boolean {
  if (filter === "all") return true;
  if (filter === "duplicate") return entry.status !== "dropped" && isDuplicate(entry);
  return entry.status === filter;
}

export function filterCounts(entries: readonly ReviewEntryFields[]): Record<ReviewFilter, number> {
  return Object.fromEntries(
    REVIEW_FILTERS.map(({ value }) => [
      value,
      entries.filter((entry) => matchesFilter(entry, value)).length,
    ]),
  ) as Record<ReviewFilter, number>;
}

/** Reasons that keep a question from being imported as it stands (`stage.ts`). */
const FIX_CODES = ["needs_fix", "unmarked_key", "not_in_source", "relies_on_image", "cut_off"];

/**
 * The status a dropped entry goes back to. The table keeps no earlier status, so it is worked out
 * again the way staging decided it: no NGN type, then anything to fix, then a missing key.
 */
export function restoredStatus(entry: {
  kind: "item" | "case_study";
  type: string | null;
  item: unknown;
  reasons: readonly ReviewReason[];
}): Exclude<ReviewStatus, "dropped"> {
  if (entry.kind === "item" && entry.type === null) return "not_importable";
  if (entry.item === null || entry.item === undefined) return "needs_fix";
  if (hasReason(entry.reasons, FIX_CODES)) return "needs_fix";
  if (hasReason(entry.reasons, ["needs_answer"])) return "needs_answer";
  return "ready";
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export interface ImportSummary {
  questions: number;
  caseStudies: number;
  /** The button's words: "Import 3 questions and 1 case study". */
  label: string;
  /** Why the import cannot run yet; empty when nothing blocks it. */
  blockers: string[];
}

function blocker(
  entries: readonly ReviewEntryFields[],
  status: "needs_answer" | "needs_fix",
): string | null {
  const count = entries.filter((entry) => entry.status === status).length;
  if (count === 0) return null;
  const allCases = entries
    .filter((entry) => entry.status === status)
    .every((entry) => entry.kind === "case_study");
  const noun = allCases
    ? plural(count, "case study", "case studies")
    : plural(count, "question", "questions");
  const one = count === 1;
  return status === "needs_answer"
    ? `${noun} ${one ? "needs" : "need"} an answer. Add ${one ? "its key" : "their keys"} or drop ${one ? "it" : "them"}.`
    : `${noun} ${one ? "needs" : "need"} a fix. Fix ${one ? "it" : "them"} or drop ${one ? "it" : "them"}.`;
}

/**
 * What "Import" would bring in: every kept entry (not dropped, not "not importable"). It is blocked
 * while any of them needs an answer or a fix, and says why.
 */
export function importSummary(entries: readonly ReviewEntryFields[]): ImportSummary {
  const kept = entries.filter(
    (entry) => entry.status !== "dropped" && entry.status !== "not_importable",
  );
  const caseStudies = kept.filter((entry) => entry.kind === "case_study").length;
  const questions = kept.length - caseStudies;
  const parts = [
    questions > 0 || caseStudies === 0 ? plural(questions, "question", "questions") : null,
    caseStudies > 0 ? plural(caseStudies, "case study", "case studies") : null,
  ].filter((part): part is string => part !== null);
  const blockers = [blocker(kept, "needs_answer"), blocker(kept, "needs_fix")].filter(
    (line): line is string => line !== null,
  );
  if (kept.length === 0) blockers.push("Nothing is left to import. Restore a question first.");
  return { questions, caseStudies, label: `Import ${parts.join(" and ")}`, blockers };
}

/**
 * What the confirmation before an import says (#593): what goes into the quiz, and what was left
 * out, each in one sentence.
 */
export function importConfirmation(
  entries: readonly ReviewEntryFields[],
  quizName: string,
): string[] {
  const summary = importSummary(entries);
  const parts = [
    summary.questions > 0 || summary.caseStudies === 0
      ? plural(summary.questions, "question", "questions")
      : null,
    summary.caseStudies > 0 ? plural(summary.caseStudies, "case study", "case studies") : null,
  ].filter((part): part is string => part !== null);
  const one = summary.questions + summary.caseStudies === 1;
  const dropped = entries.filter((entry) => entry.status === "dropped").length;
  const unusable = entries.filter((entry) => entry.status === "not_importable").length;
  const left = [
    dropped > 0 ? `${dropped} dropped` : null,
    unusable > 0 ? `${unusable} not importable` : null,
  ].filter((part): part is string => part !== null);
  return [
    `${parts.join(" and ")} will be added to ${quizName} as ${one ? "a draft" : "drafts"}.`,
    ...(left.length > 0 ? [`Left out: ${left.join(" and ")}.`] : []),
    "The uploaded files are then deleted.",
  ];
}

/** After an import (#348): what went into the quiz, in one sentence. */
export function importedSentence(questions: number, caseStudies: number, quizName: string): string {
  const parts = [
    questions > 0 || caseStudies === 0 ? plural(questions, "question", "questions") : null,
    caseStudies > 0 ? plural(caseStudies, "case study", "case studies") : null,
  ].filter((part): part is string => part !== null);
  const one = questions + caseStudies === 1;
  return `${parts.join(" and ")} ${one ? "was" : "were"} added to ${quizName} as ${one ? "a draft" : "drafts"}.`;
}

/**
 * What to tell the teacher about answers that reached no question (#592): one plain sentence
 * each, and none when there is nothing to say.
 */
export function answerNotes(answers: { unmatched: number; dropped: number }): string[] {
  const one = answers.dropped === 1;
  return [
    answers.unmatched > 0
      ? `${plural(answers.unmatched, "answer", "answers")} in the document could not be matched to a question. Check the questions that need an answer.`
      : null,
    answers.dropped > 0
      ? `${plural(answers.dropped, "answer", "answers")} the AI reported ${one ? "was" : "were"} not found in the document, so ${one ? "it was" : "they were"} left out.`
      : null,
  ].filter((note): note is string => note !== null);
}

export interface FileGroup<T extends ReviewEntryFields = ReviewEntryView> {
  name: string;
  entries: T[];
}

/** Entries under their file, in upload order and source order; files with none are left out. */
export function groupByFile<T extends ReviewEntryFields>(
  entries: readonly T[],
  fileNames: readonly string[],
): FileGroup<T>[] {
  const sorted = [...entries].sort((a, b) => a.position - b.position);
  const named = fileNames.map((name, place) => ({
    name,
    entries: sorted.filter(
      (entry) => Math.floor(entry.position / REVIEW_POSITIONS_PER_FILE) === place,
    ),
  }));
  const orphans = sorted.filter(
    (entry) => Math.floor(entry.position / REVIEW_POSITIONS_PER_FILE) >= fileNames.length,
  );
  return [...named, ...(orphans.length ? [{ name: "Another file", entries: orphans }] : [])].filter(
    (group) => group.entries.length > 0,
  );
}

/** The types a question can be read again as: every NGN type but its own. A case study has none. */
export function retypeChoices(
  entry: Pick<ReviewEntryView, "kind" | "type">,
): { value: ItemType; label: string }[] {
  if (entry.kind !== "item") return [];
  return ITEM_TYPES.filter((type) => type !== entry.type).map((type) => ({
    value: type,
    label: ITEM_TYPE_LABELS[type],
  }));
}
