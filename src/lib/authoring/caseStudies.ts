import type { SupabaseClient } from "@supabase/supabase-js";
import { ARCHIVE_ERRORS, isArchivedError } from "@/lib/authoring/archive";
import {
  caseStudyBlockers,
  type CaseStudyStepState,
  type ReadinessPurpose,
} from "@/lib/authoring/caseStudyReadiness";
import { fromEhrForm } from "@/lib/authoring/forms/ehr";
import { parseEhrDraft } from "@/lib/authoring/forms/ehrDraft";
import { withinItemSizeLimit } from "@/lib/authoring/payloadSize";
import { isRateLimitedError, RATE_LIMIT_ERRORS } from "@/lib/authoring/rateLimit";
import type { ItemType } from "@/lib/ngn/labels";
import { publishBlockers } from "@/lib/ngn/quality";
import type { CjmmStep } from "@/lib/ngn/types";
import { validateCaseStudy } from "@/lib/ngn/validate";
import type { Database, Json } from "@/lib/supabase/database.types";
import { fromItemRow } from "@/lib/supabase/itemRows";

type Client = SupabaseClient<Database>;

export type CaseStudyResult<T = undefined> =
  { ok: true; value: T } | { ok: false; error: string; blockers?: string[] };

export const CASE_STUDY_ERRORS = {
  gone: "This case study no longer exists.",
  failed: "The case study could not be saved. Try again.",
  tooLarge: "This case study is too large to save. Shorten the longest patient record text.",
  wrongBank: "That question is in another quiz. Use a question from this case study's quiz.",
  alreadyStep: "That question is already in this case study. Choose a different question.",
  badOrder: "The questions could not be reordered. Reload the page and try again.",
  notReady: "The case study is not ready to publish yet.",
} as const;

/**
 * A new draft's record: one time point and no tabs yet. Valid to store, not to publish. The
 * patient's age and sex are left out rather than guessed (an age of 0 would read as a newborn),
 * so the record editor (#87) opens a header without them.
 */
export function emptyRecord(): Json {
  return {
    patientHeader: { setting: "" },
    timePoints: [{ id: "t1", label: "Admission" }],
    tabs: [],
  };
}

/** Starts a draft case study in a bank. RLS decides whether the caller may write that bank. */
export async function createCaseStudy(
  client: Client,
  args: { bankId: string; orgId: string; userId: string; title: string },
): Promise<CaseStudyResult<{ id: string }>> {
  const { data, error } = await client
    .from("case_studies")
    .insert({
      bank_id: args.bankId,
      org_id: args.orgId,
      title: args.title,
      ehr: emptyRecord(),
      status: "draft",
      created_by: args.userId,
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: CASE_STUDY_ERRORS.failed };
  return { ok: true, value: { id: data.id } };
}

/** Saves the record (EHR) as a draft; the whole case study is validated only at publish. */
export async function saveRecord(
  client: Client,
  caseStudyId: string,
  record: unknown,
): Promise<CaseStudyResult> {
  if (!withinItemSizeLimit(record)) return { ok: false, error: CASE_STUDY_ERRORS.tooLarge };
  const { data, error } = await client
    .from("case_studies")
    .update({ ehr: record as Json, status: "draft" })
    .eq("id", caseStudyId)
    .select("id");
  if (isRateLimitedError(error)) return { ok: false, error: RATE_LIMIT_ERRORS.limited };
  if (isArchivedError(error)) return { ok: false, error: ARCHIVE_ERRORS.caseStudyArchived };
  if (error) return { ok: false, error: CASE_STUDY_ERRORS.failed };
  if (data.length === 0) return { ok: false, error: CASE_STUDY_ERRORS.gone };
  return { ok: true, value: undefined };
}

/**
 * The record editor's Save: the request's size first, then the form's strict draft shape, then the
 * record it describes, stored as a draft. An unfinished record saves; publishing checks it whole.
 */
export async function saveRecordForm(
  client: Client,
  caseStudyId: string,
  values: unknown,
): Promise<CaseStudyResult> {
  if (!withinItemSizeLimit(values)) return { ok: false, error: CASE_STUDY_ERRORS.tooLarge };
  const draft = parseEhrDraft(values);
  if (!draft.ok) return { ok: false, error: draft.error };
  return saveRecord(client, caseStudyId, fromEhrForm(draft.values));
}

/**
 * The clinical judgment step an item is pinned to by its place in a case study, or null when it
 * is not a step. Saving and publishing an item write this rather than whatever the form carries,
 * so a draft saved from a half-written form can never unpin a step.
 */
export async function pinnedStepFor(client: Client, itemId: string): Promise<CjmmStep | null> {
  const { data, error } = await client
    .from("case_study_items")
    .select("position")
    .eq("item_id", itemId)
    .maybeSingle();
  if (error || !data) return null;
  return data.position as CjmmStep;
}

/**
 * Starts a step: a new draft item of the chosen type in the case study's own bank, pinned to the
 * step and placed at it. When the step already had an item (the author changed its type), the old
 * item is removed if it is still a draft; a published one stays in the bank. It is one database
 * call that locks the case study first, so two tabs changing the same step take turns and neither
 * leaves an orphan draft behind; a failure anywhere in it writes nothing.
 */
export async function startStep(
  client: Client,
  args: { caseStudyId: string; position: CjmmStep; type: ItemType },
): Promise<CaseStudyResult<{ itemId: string }>> {
  const { data, error } = await client.rpc("start_case_study_step", {
    target: args.caseStudyId,
    step_position: args.position,
    step_type: args.type,
  });
  // 54000: this author is over the step limit (#123). P0002: the function could not see the case
  // study (gone, or another org's).
  if (isRateLimitedError(error)) return { ok: false, error: RATE_LIMIT_ERRORS.limited };
  if (error?.code === "P0002") return { ok: false, error: CASE_STUDY_ERRORS.gone };
  if (error || !data) return { ok: false, error: CASE_STUDY_ERRORS.failed };
  return { ok: true, value: { itemId: data } };
}

/**
 * Places an item at a position, or replaces the item already there, in one database call that also
 * sets the item's CJMM step to the position. The bank and org come from the case study itself.
 */
export async function placeStep(
  client: Client,
  args: { caseStudyId: string; position: CjmmStep; itemId: string },
): Promise<CaseStudyResult> {
  const { error } = await client.rpc("place_case_study_step", {
    target: args.caseStudyId,
    step_position: args.position,
    step_item: args.itemId,
  });
  if (!error) return { ok: true, value: undefined };
  if (isRateLimitedError(error)) return { ok: false, error: RATE_LIMIT_ERRORS.limited };
  // 55000: the item or the case study is archived; the rest is the placement itself.
  if (isArchivedError(error)) return { ok: false, error: ARCHIVE_ERRORS.stepArchived };
  // 23503: the item is in another bank (or org). 23505: it is already another step here.
  if (error.code === "23503") return { ok: false, error: CASE_STUDY_ERRORS.wrongBank };
  if (error.code === "23505") return { ok: false, error: CASE_STUDY_ERRORS.alreadyStep };
  return { ok: false, error: CASE_STUDY_ERRORS.failed };
}

/** Reorders every step at once through the database function, so no state ever loses a step. */
export async function reorderSteps(
  client: Client,
  caseStudyId: string,
  itemIds: readonly string[],
): Promise<CaseStudyResult> {
  const { error } = await client.rpc("reorder_case_study_steps", {
    target: caseStudyId,
    item_ids: [...itemIds],
  });
  if (isRateLimitedError(error)) return { ok: false, error: RATE_LIMIT_ERRORS.limited };
  if (isArchivedError(error)) return { ok: false, error: ARCHIVE_ERRORS.caseStudyArchived };
  if (error) return { ok: false, error: CASE_STUDY_ERRORS.badOrder };
  return { ok: true, value: undefined };
}

/**
 * A case study with its steps and each step's item, keys included (authors may read their own
 * org's keys, ADR 0003). The builder page, the export and publish all read it through this one
 * select. The embeds name the org keys: the steps migration adds a second key pair between these
 * tables, so PostgREST refuses an unnamed embed as ambiguous.
 */
export const CASE_STUDY_WITH_STEPS =
  "id, bank_id, title, tags, status, ehr, case_study_items!case_study_items_case_org_fkey (position, item_id, items!case_study_items_item_org_fkey (id, type, cjmm_step, tags, version, status, content, answer_key, rationale, scoring, ai_drafted))" as const;

/** A step item as the builder reads it: its stored columns and whether it is published. */
type StoredStepItem = Parameters<typeof fromItemRow>[0] & { status: string };

/** A case study row with its steps, as the builder page and publish both read it. */
export interface StoredCaseStudyRow {
  id: string;
  title: string;
  tags: string[];
  ehr: unknown;
  case_study_items: readonly { position: number; item_id: string; items: StoredStepItem | null }[];
}

/**
 * Whether a step's item counts as published for the case study: published, still valid, and with
 * the general rationale publishing now needs, since an item published before that rule may lack one.
 */
export function stepItemPublishable(item: StoredStepItem | null): boolean {
  if (!item || item.status !== "published") return false;
  const stored = fromItemRow(item);
  return stored.ok && publishBlockers(stored.value).length === 0;
}

type AssembledCaseStudy = Extract<ReturnType<typeof validateCaseStudy>, { ok: true }>["value"];

/**
 * Where each placed step stands. For a preview, a step is ready once its item is finished; for
 * publishing, the item must also be published. A step whose item is pinned to another clinical
 * judgment step is flagged, so it gets its own reason instead of failing validation vaguely.
 */
export function caseStudyStepStates(
  row: Pick<StoredCaseStudyRow, "case_study_items">,
  purpose: ReadinessPurpose,
): CaseStudyStepState[] {
  return row.case_study_items.map((step) => {
    const stored = step.items ? fromItemRow(step.items) : null;
    return {
      position: step.position as CjmmStep,
      itemId: step.item_id,
      // For publishing, stepItemPublishable also wants the rationale publishing now needs.
      itemReady: purpose === "preview" ? Boolean(stored?.ok) : stepItemPublishable(step.items),
      wrongStep: Boolean(step.items && step.items.cjmm_step !== step.position),
    };
  });
}

/**
 * The stored case study put back together as the player reads it, checked against the whole case
 * study schema. For a preview, every step's item must be finished; for publishing, each must also
 * be published. Otherwise, the plain reasons from `caseStudyBlockers`.
 */
export function assembleCaseStudy(
  row: StoredCaseStudyRow,
  purpose: ReadinessPurpose,
): { ok: true; caseStudy: AssembledCaseStudy } | { ok: false; blockers: string[] } {
  const record = row.ehr as { tabs?: unknown[] } | null;
  const steps = caseStudyStepStates(row, purpose);
  const blockers = caseStudyBlockers(
    {
      titleWritten: row.title.trim().length > 0,
      recordTabCount: Array.isArray(record?.tabs) ? record.tabs.length : 0,
      steps,
    },
    purpose,
  );
  if (blockers.length > 0) return { ok: false, blockers };

  const items = [...row.case_study_items]
    .sort((a, b) => a.position - b.position)
    .map((step) => (step.items ? fromItemRow(step.items) : null))
    .map((stored) => (stored?.ok ? stored.value : null));
  const validated = validateCaseStudy({
    id: row.id,
    title: row.title,
    tags: row.tags,
    ehr: row.ehr,
    items,
  });
  return validated.ok
    ? { ok: true, caseStudy: validated.value }
    : { ok: false, blockers: ["Check each step and the patient record, then try again."] };
}

/**
 * Publishes only a case study whose record, title and six steps are all ready, validated against
 * the whole case study schema. Returns the builder's plain reasons when it is not ready.
 */
export async function publishCaseStudy(
  client: Client,
  caseStudyId: string,
): Promise<CaseStudyResult> {
  const { data: row, error } = await client
    .from("case_studies")
    .select(CASE_STUDY_WITH_STEPS)
    .eq("id", caseStudyId)
    .maybeSingle();
  if (error) return { ok: false, error: CASE_STUDY_ERRORS.failed };
  if (!row) return { ok: false, error: CASE_STUDY_ERRORS.gone };

  const assembled = assembleCaseStudy(row, "publish");
  if (!assembled.ok) {
    return { ok: false, error: CASE_STUDY_ERRORS.notReady, blockers: assembled.blockers };
  }

  const { error: publishError } = await client
    .from("case_studies")
    .update({ status: "published" })
    .eq("id", caseStudyId);
  if (isRateLimitedError(publishError)) return { ok: false, error: RATE_LIMIT_ERRORS.limited };
  if (isArchivedError(publishError)) {
    return { ok: false, error: ARCHIVE_ERRORS.caseStudyArchived };
  }
  if (publishError) return { ok: false, error: CASE_STUDY_ERRORS.failed };
  return { ok: true, value: undefined };
}
