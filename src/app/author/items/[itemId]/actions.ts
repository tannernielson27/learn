"use server";

import { revalidatePath } from "next/cache";
import type { SaveResult } from "@/components/authoring/EditorShell";
import { fromDropdownClozeForm, fromDropdownRationaleForm } from "@/lib/authoring/forms/cloze";
import { fromBowtieForm } from "@/lib/authoring/forms/bowtie";
import { parseBowtieDraft } from "@/lib/authoring/forms/bowtieDraft";
import { parseClozeDraft } from "@/lib/authoring/forms/clozeDraft";
import type { DraftParseResult } from "@/lib/authoring/forms/draft";
import { fromDragdropClozeForm, fromDragdropRationaleForm } from "@/lib/authoring/forms/dragdrop";
import { parseDragDropDraft } from "@/lib/authoring/forms/dragdropDraft";
import { fromDropdownTableForm } from "@/lib/authoring/forms/dropdownTable";
import { parseDropdownTableDraft } from "@/lib/authoring/forms/dropdownTableDraft";
import { fromHighlightTableForm, fromHighlightTextForm } from "@/lib/authoring/forms/highlight";
import {
  parseHighlightTableDraft,
  parseHighlightTextDraft,
} from "@/lib/authoring/forms/highlightDraft";
import { fromOrderedResponseForm } from "@/lib/authoring/forms/orderedResponse";
import { parseOrderedResponseDraft } from "@/lib/authoring/forms/orderedResponseDraft";
import {
  fromMatrixMultipleChoiceForm,
  fromMatrixMultipleResponseForm,
} from "@/lib/authoring/forms/matrix";
import { parseMatrixDraft } from "@/lib/authoring/forms/matrixDraft";
import { fromMultipleChoiceForm } from "@/lib/authoring/forms/multipleChoice";
import { parseMultipleChoiceDraft } from "@/lib/authoring/forms/multipleChoiceDraft";
import { fromMultipleResponseForm } from "@/lib/authoring/forms/multipleResponse";
import { parseMultipleResponseDraft } from "@/lib/authoring/forms/multipleResponseDraft";
import { fromGroupingForm } from "@/lib/authoring/forms/multipleResponseGrouping";
import { parseGroupingDraft } from "@/lib/authoring/forms/multipleResponseGroupingDraft";
import { ARCHIVE_ERRORS, isArchivedError } from "@/lib/authoring/archive";
import { pinnedStepFor } from "@/lib/authoring/caseStudies";
import { isUuid } from "@/lib/authoring/ids";
import { withinItemSizeLimit } from "@/lib/authoring/payloadSize";
import { checkPublishable, PUBLISH_CHECK_ERRORS } from "@/lib/authoring/publishCheck";
import { isRateLimitedError, RATE_LIMIT_ERRORS } from "@/lib/authoring/rateLimit";
import { keptDraftedMarks } from "@/lib/authoring/rationaleSuggestion";
import { requireWriter } from "@/lib/authoring/writer";
import { nextPublishedVersion } from "@/lib/authoring/versions";
import type { ItemType } from "@/lib/ngn/labels";
import type { Item } from "@/lib/ngn/schemas";
import type { Json } from "@/lib/supabase/database.types";
import { toItemRow } from "@/lib/supabase/itemRows";

const GONE: SaveResult = { ok: false, error: "This question no longer exists." };
const TOO_LARGE: SaveResult = {
  ok: false,
  error: "This question is too large to save. Shorten the longest text, or split it in two.",
};
const SAVE_FAILED: SaveResult = { ok: false, error: "The draft could not be saved. Try again." };
const PUBLISH_FAILED: SaveResult = {
  ok: false,
  error: "The question could not be published. Try again.",
};
/** The database refuses to change archived content (see the archive migration). */
const ARCHIVED: SaveResult = { ok: false, error: ARCHIVE_ERRORS.itemArchived };
/**
 * `items_guard_variant_marks` refuses to publish a key the teacher has not confirmed (#623), as a
 * check violation whose message names the answer key.
 */
const UNCONFIRMED_KEY_CODE = "23514";
const KEY_UNCONFIRMED: SaveResult = { ok: false, error: PUBLISH_CHECK_ERRORS.keyUnconfirmed };
/** The database refuses the write itself past the limit (#123), not only the action above it. */
const LIMITED: SaveResult = { ok: false, error: RATE_LIMIT_ERRORS.limited };

function revalidateItem(itemId: string) {
  revalidatePath(`/author/items/${itemId}`);
  revalidatePath("/author/banks/[bankId]", "page");
  // A step item saved inside the case study builder changes that case study's rail.
  revalidatePath("/author/case-studies/[caseStudyId]", "page");
}

/**
 * Stores a draft. The request's size is checked before anything is parsed, then it must pass its
 * type's strict draft schema. A draft need not be a valid item, but it has the item's shape, so it
 * splits into columns the same way. The update is pinned to the row's type, so a draft can never
 * change what kind of item a row is.
 */
async function saveDraft<Values>(
  itemId: string,
  type: ItemType,
  values: unknown,
  parse: (values: unknown) => DraftParseResult<Values>,
  toInput: (values: Values) => unknown,
  drafted: unknown,
): Promise<SaveResult> {
  if (!isUuid(itemId)) return GONE;
  if (!withinItemSizeLimit(values)) return TOO_LARGE;
  const draft = parse(values);
  if (!draft.ok) return { ok: false, error: draft.error };

  const { supabase } = await requireWriter(`/author/items/${itemId}`);
  // No pre-check of the save limit: the update below is the check. The items trigger charges it a
  // `save` (20260921200000) and refuses it with 54000 past the limit, which says LIMITED.
  // A case study step's position decides its clinical judgment step, not the submitted form.
  const pinned = await pinnedStepFor(supabase, itemId);
  const row = toItemRow(toInput(draft.values) as Item);
  const { data, error } = await supabase
    .from("items")
    .update({
      content: row.content,
      answer_key: row.answer_key,
      rationale: row.rationale,
      scoring: row.scoring,
      tags: row.tags,
      cjmm_step: pinned ?? row.cjmm_step,
      // Author-only (ADR 0018 decision 7): which rationale text was drafted with AI and kept.
      ai_drafted: keptDraftedMarks(drafted, row.rationale),
      status: "draft",
    })
    .eq("id", itemId)
    .eq("type", type)
    .select("id");
  if (isRateLimitedError(error)) return LIMITED;
  if (isArchivedError(error)) return ARCHIVED;
  if (error) return SAVE_FAILED;
  if (data.length === 0) return GONE;

  revalidateItem(itemId);
  return { ok: true };
}

/**
 * Publishes only a schema-valid item of the row's own type with a general rationale (spec §6) and,
 * for a variant, a key the teacher confirmed (#623, read from the row, never from the request),
 * within the size limit, and appends a snapshot to its version history. The server sets the version
 * (from stored history) and the id (from the route); neither is taken from the submitted item. The
 * database refuses an unconfirmed key too (`items_guard_variant_marks`), whatever path writes it.
 */
async function publish(
  itemId: string,
  type: ItemType,
  input: unknown,
  drafted: unknown,
): Promise<SaveResult> {
  if (!isUuid(itemId)) return GONE;
  if (!withinItemSizeLimit(input)) return TOO_LARGE;

  const { supabase, orgId } = await requireWriter(`/author/items/${itemId}`);
  const { data: stored, error: storedError } = await supabase
    .from("items")
    .select("answer_key_confirmed")
    .eq("id", itemId)
    .eq("type", type)
    .maybeSingle();
  if (storedError) return PUBLISH_FAILED;
  if (!stored) return GONE;
  const checked = checkPublishable(input, type, {
    answerKeyConfirmed: stored.answer_key_confirmed,
  });
  if (!checked.ok) return { ok: false, error: checked.error };

  // No pre-check of the publish limit: the update below is the check. The items trigger charges a
  // row set to 'published' a `publish` (20260921200000) and refuses it with 54000 past the limit,
  // which says LIMITED; nothing is written before it.
  const { data: latest, error: latestError } = await supabase
    .from("item_versions")
    .select("version")
    .eq("item_id", itemId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestError) return PUBLISH_FAILED;

  const version = nextPublishedVersion(latest?.version ?? null);
  // A case study step's position decides its clinical judgment step, in the row and the snapshot.
  const pinned = await pinnedStepFor(supabase, itemId);
  const item = { ...checked.item, id: itemId, version, ...(pinned ? { cjmmStep: pinned } : {}) };
  const row = toItemRow(item);
  const aiDrafted = keptDraftedMarks(drafted, row.rationale);

  const { data, error } = await supabase
    .from("items")
    .update({
      content: row.content,
      answer_key: row.answer_key,
      rationale: row.rationale,
      scoring: row.scoring,
      tags: row.tags,
      cjmm_step: row.cjmm_step,
      version,
      ai_drafted: aiDrafted,
      status: "published",
    })
    .eq("id", itemId)
    .eq("type", type)
    .select("id");
  if (isRateLimitedError(error)) return LIMITED;
  if (isArchivedError(error)) return ARCHIVED;
  // The key was un-confirmed between the read above and this write: the database refused it.
  if (error?.code === UNCONFIRMED_KEY_CODE && /answer key/.test(error.message)) {
    return KEY_UNCONFIRMED;
  }
  if (error) return PUBLISH_FAILED;
  if (data.length === 0) return GONE;

  const { error: versionError } = await supabase.from("item_versions").insert({
    item_id: itemId,
    org_id: orgId,
    version,
    snapshot: JSON.parse(JSON.stringify(item)) as Json,
    // Beside the snapshot, never in it: learn.v1 does not carry the marks (ADR 0018).
    ai_drafted: aiDrafted,
  });
  if (isRateLimitedError(versionError)) return LIMITED;
  if (versionError) {
    return {
      ok: false,
      error: "The question was published, but its version history was not recorded. Publish again.",
    };
  }

  revalidateItem(itemId);
  return { ok: true };
}

export async function saveMultipleChoiceDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "multiple_choice",
    values,
    parseMultipleChoiceDraft,
    fromMultipleChoiceForm,
    drafted,
  );
}

export async function publishMultipleChoice(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "multiple_choice", input, drafted);
}

export async function saveMultipleResponseDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "multiple_response",
    values,
    parseMultipleResponseDraft,
    fromMultipleResponseForm,
    drafted,
  );
}

export async function publishMultipleResponse(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "multiple_response", input, drafted);
}

export async function saveGroupingDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "multiple_response_grouping",
    values,
    parseGroupingDraft,
    fromGroupingForm,
    drafted,
  );
}

export async function publishGrouping(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "multiple_response_grouping", input, drafted);
}

export async function saveMatrixMultipleChoiceDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "matrix_multiple_choice",
    values,
    parseMatrixDraft,
    fromMatrixMultipleChoiceForm,
    drafted,
  );
}

export async function publishMatrixMultipleChoice(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "matrix_multiple_choice", input, drafted);
}

export async function saveMatrixMultipleResponseDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "matrix_multiple_response",
    values,
    parseMatrixDraft,
    fromMatrixMultipleResponseForm,
    drafted,
  );
}

export async function publishMatrixMultipleResponse(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "matrix_multiple_response", input, drafted);
}

export async function saveDropdownTableDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "dropdown_table",
    values,
    parseDropdownTableDraft,
    fromDropdownTableForm,
    drafted,
  );
}

export async function publishDropdownTable(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "dropdown_table", input, drafted);
}

export async function saveDropdownClozeDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "dropdown_cloze",
    values,
    parseClozeDraft,
    fromDropdownClozeForm,
    drafted,
  );
}

export async function publishDropdownCloze(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "dropdown_cloze", input, drafted);
}

export async function saveDropdownRationaleDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "dropdown_rationale",
    values,
    parseClozeDraft,
    fromDropdownRationaleForm,
    drafted,
  );
}

export async function publishDropdownRationale(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "dropdown_rationale", input, drafted);
}

export async function saveHighlightTextDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "highlight_text",
    values,
    parseHighlightTextDraft,
    fromHighlightTextForm,
    drafted,
  );
}

export async function publishHighlightText(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "highlight_text", input, drafted);
}

export async function saveHighlightTableDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "highlight_table",
    values,
    parseHighlightTableDraft,
    fromHighlightTableForm,
    drafted,
  );
}

export async function publishHighlightTable(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "highlight_table", input, drafted);
}

export async function saveDragdropClozeDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "dragdrop_cloze",
    values,
    parseDragDropDraft,
    fromDragdropClozeForm,
    drafted,
  );
}

export async function publishDragdropCloze(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "dragdrop_cloze", input, drafted);
}

export async function saveDragdropRationaleDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "dragdrop_rationale",
    values,
    parseDragDropDraft,
    fromDragdropRationaleForm,
    drafted,
  );
}

export async function publishDragdropRationale(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "dragdrop_rationale", input, drafted);
}

export async function saveOrderedResponseDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(
    itemId,
    "ordered_response",
    values,
    parseOrderedResponseDraft,
    fromOrderedResponseForm,
    drafted,
  );
}

export async function publishOrderedResponse(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "ordered_response", input, drafted);
}

export async function saveBowtieDraft(
  itemId: string,
  values: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return saveDraft(itemId, "bowtie", values, parseBowtieDraft, fromBowtieForm, drafted);
}

export async function publishBowtie(
  itemId: string,
  input: unknown,
  drafted?: unknown,
): Promise<SaveResult> {
  return publish(itemId, "bowtie", input, drafted);
}
