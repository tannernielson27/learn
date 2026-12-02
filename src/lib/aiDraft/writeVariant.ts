import { isUuid } from "@/lib/authoring/ids";
import { isRateLimitedError, RATE_LIMIT_ERRORS } from "@/lib/authoring/rateLimit";
import type { RouteAuthor } from "@/lib/authoring/session";
import { VARIANT_ERRORS, isVariantType, variantDraftedPaths } from "@/lib/authoring/variant";
import type { Item } from "@/lib/ngn/schemas";
import { fromItemRow, toItemRow } from "@/lib/supabase/itemRows";
import type { VariantDraftResult } from "./variant";

/**
 * Write a variant (#623), from the request to the new draft. The Server Action
 * (`src/app/author/items/[itemId]/writeVariant.ts`) wires it; this holds the order, so it can be
 * tested without Next or a database:
 *
 * 1. the flag (`AI_DRAFT_ENABLED`) before anything is read;
 * 2. an author of a workspace that may write, or "This question no longer exists": a student,
 *    someone signed out and another workspace's teacher (whose read RLS answers with no row) all
 *    hear the same;
 * 3. the question read again from the database, never from the request (ADR 0018 rule 6);
 * 4. before any limiter, reservation or model call: a standalone question (a case study step has
 *    no variant), of a type in the first slice, whose own key is confirmed and complete;
 * 5. the drafting call, which takes the limiter and the reservations itself and repairs once;
 * 6. one insert, as the teacher, under RLS: a draft in the same quiz and folder, with the same
 *    type, step, tags and scoring rule, its key unconfirmed, linked to its source and marked
 *    Drafted with AI. The source is never written to (rule 2).
 */

type Answer = { data: unknown; error: unknown };

/** The few calls this needs, typed loosely so a test can stand in for Supabase. */
interface WriteClient {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): { maybeSingle(): PromiseLike<Answer> };
    };
    insert(row: Record<string, unknown>): { select(columns: string): PromiseLike<Answer> };
  };
}

export type WriteVariantResult =
  { status: "created"; id: string } | { status: "refused"; error: string };

export interface WriteVariantDeps {
  /** `aiDraftEnabled()`. */
  enabled: boolean;
  /** `authorForRoute`, which answers rather than redirects. */
  author: () => Promise<RouteAuthor>;
  draft: (input: {
    orgId: string;
    userId: string;
    id: string;
    source: Item;
  }) => Promise<VariantDraftResult>;
  /** The new question's id. */
  newId?: () => string;
}

const ITEM_COLUMNS =
  "id, bank_id, org_id, folder_id, type, cjmm_step, tags, version, status, content, answer_key, rationale, scoring, answer_key_confirmed";

interface StoredItem {
  id: string;
  bank_id: string;
  org_id: string;
  folder_id: string | null;
  type: string;
  cjmm_step: number | null;
  tags: string[];
  version: number;
  status: string;
  answer_key_confirmed: boolean;
  content: never;
  answer_key: never;
  rationale: never;
  scoring: never;
}

const refused = (error: string): WriteVariantResult => ({ status: "refused", error });

export async function writeVariantFor(
  itemId: unknown,
  deps: WriteVariantDeps,
): Promise<WriteVariantResult> {
  if (typeof itemId !== "string" || !isUuid(itemId)) return refused(VARIANT_ERRORS.notFound);
  if (!deps.enabled) return refused(VARIANT_ERRORS.off);

  const author = await deps.author();
  if (author.status !== "ok") return refused(VARIANT_ERRORS.notFound);
  // A workspace without access may read but not spend or write (#521).
  if (author.readOnly) return refused(VARIANT_ERRORS.off);
  const supabase = author.supabase as unknown as WriteClient;

  // Authors read their own workspace's keys (ADR 0003); RLS gives anyone else no row.
  const read = await supabase.from("items").select(ITEM_COLUMNS).eq("id", itemId).maybeSingle();
  if (read.error) return refused(VARIANT_ERRORS.failed);
  const row = read.data as StoredItem | null;
  if (!row || row.status === "archived") return refused(VARIANT_ERRORS.notFound);

  const place = await supabase
    .from("case_study_items")
    .select("case_study_id")
    .eq("item_id", itemId)
    .maybeSingle();
  if (place.error) return refused(VARIANT_ERRORS.failed);
  if (place.data) return refused(VARIANT_ERRORS.caseStudyStep);
  if (!isVariantType(row.type)) return refused(VARIANT_ERRORS.unavailable);
  if (row.answer_key_confirmed === false) return refused(VARIANT_ERRORS.unconfirmed);
  const source = fromItemRow(row);
  if (!source.ok) return refused(VARIANT_ERRORS.noKey);

  const id = (deps.newId ?? (() => crypto.randomUUID()))();
  const drafted = await deps.draft({
    orgId: author.orgId,
    userId: author.userId,
    id,
    source: { ...source.value, id: row.id },
  });
  if (drafted.status !== "drafted") return drafted;

  const item: Item = { ...drafted.item, id, version: 1 };
  const { data, error } = await supabase
    .from("items")
    .insert({
      id,
      bank_id: row.bank_id,
      org_id: row.org_id,
      folder_id: row.folder_id,
      created_by: author.userId,
      status: "draft",
      ...toItemRow(item),
      // Author-only (ADR 0018 decision 7): never in the item, so learn.v1 does not change.
      ai_drafted: variantDraftedPaths(item),
      answer_key_confirmed: false,
      variant_of: row.id,
    })
    .select("id");
  if (isRateLimitedError(error as { code?: string } | null)) {
    return refused(RATE_LIMIT_ERRORS.limited);
  }
  if (error || !Array.isArray(data) || data.length === 0) return refused(VARIANT_ERRORS.notSaved);
  return { status: "created", id };
}
