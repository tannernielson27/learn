import { caseSteps, stepsNeedingAttention } from "@/lib/authoring/aiImportCaseStudy";
import type {
  PreviewQuestion,
  ReviewEntryView,
  ReviewListEntry,
  ReviewPreview,
} from "@/lib/authoring/aiImportReview";
import { keyResponse } from "@/lib/ngn/presentation";
import { ehrRecordSchema, itemSchema } from "@/lib/ngn/schemas";
import { toKeylessItem } from "@/lib/ngn/submit";

/**
 * The review list's previews, worked out where the schemas already are (the review read, and the
 * gallery's server page). The review screen is a Client Component, and parsing each staged
 * question there shipped every NGN schema, and zod, to the browser for a yes or no.
 *
 * Imported by no Client Component: the review's bundle is checked for the schemas
 * (`noClientZodReview.test.ts`).
 */

/** An item with no key yet still has its type, stem and content: enough for the player. */
const drawable = (item: unknown): item is Record<string, unknown> => {
  if (typeof item !== "object" || item === null) return false;
  const value = item as { type?: unknown; stem?: unknown; content?: unknown };
  return (
    typeof value.type === "string" &&
    typeof value.stem === "object" &&
    value.stem !== null &&
    typeof value.content === "object" &&
    value.content !== null
  );
};

/** One question: on its key when it is whole, as staged when it has none, or nothing to draw. */
export function previewQuestion(item: unknown): PreviewQuestion {
  const parsed = itemSchema.safeParse(item);
  if (parsed.success) {
    const whole = parsed.data;
    return {
      state: "keyed",
      item: toKeylessItem(whole),
      key: { answerKey: whole.answerKey, rationale: whole.rationale, scoring: whole.scoring },
      response: keyResponse(whole),
    };
  }
  return drawable(item) ? { state: "unkeyed", item } : { state: "none" };
}

/** A staged entry's preview: a question, or a case study step by step (#593). */
export function reviewPreview(kind: "item" | "case_study", item: unknown): ReviewPreview {
  if (item === null || item === undefined) return { kind: "none" };
  if (kind === "item") return { kind: "item", question: previewQuestion(item) };
  const steps = caseSteps(item);
  if (!steps) return { kind: "none" };
  // The record is drawn only when it is whole; a step is still shown without it.
  const record = ehrRecordSchema.safeParse((item as { ehr?: unknown }).ehr);
  return {
    kind: "case_study",
    record: record.success ? record.data : null,
    steps: steps.map(previewQuestion),
  };
}

/** An entry as the review list sends it: the staged item replaced by what the screen draws. */
export function toListEntry({ item, ...entry }: ReviewEntryView): ReviewListEntry {
  return {
    ...entry,
    preview: reviewPreview(entry.kind, item),
    attention: entry.kind === "case_study" ? stepsNeedingAttention({ item, ...entry }) : [],
    built: item !== null,
  };
}
