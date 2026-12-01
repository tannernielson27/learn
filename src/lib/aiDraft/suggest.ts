import { editorFor, storedItemOf } from "@/components/authoring/editorFor";
import { isUuid } from "@/lib/authoring/ids";
import {
  SUGGEST_ERRORS,
  rationaleFieldsOf,
  type SuggestRationaleResult,
} from "@/lib/authoring/rationaleSuggestion";
import type { RouteAuthor } from "@/lib/authoring/session";
import { recordAtStep, type EhrRecordView } from "@/lib/ngn/chartReveal";
import { ehrRecordSchema } from "@/lib/ngn/schemas";
import type { CjmmStep } from "@/lib/ngn/types";
import { fromItemRow } from "@/lib/supabase/itemRows";
import { emptyTargets, knownIdsOf, type RationaleInput } from "./rationale";

/**
 * Suggest a rationale (#622), from the request to the drafting call. The Server Action
 * (`src/app/author/items/[itemId]/suggestRationale.ts`) wires it; this holds the order, so it can
 * be tested without Next or a database:
 *
 * 1. the flag (`AI_DRAFT_ENABLED`) before anything is read;
 * 2. an author of a workspace, or "This question no longer exists": a student, someone signed out
 *    and another workspace's teacher (whose read RLS answers with no row) all hear the same;
 * 3. the question read again from the database, never from the request (ADR 0018 rule 6);
 * 4. a complete, valid key, else a refusal before any limiter, reservation or call;
 * 5. the empty boxes, and for a case study step its record at that step;
 * 6. the drafting call, which takes the limiter and the reservation itself.
 */

type Read = { data: unknown; error: unknown };

/** The few reads this needs, typed loosely so a test can stand in for Supabase. */
interface ReadClient {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): { maybeSingle(): PromiseLike<Read> };
    };
  };
}

export interface SuggestDeps {
  /** `aiDraftEnabled()`. */
  enabled: boolean;
  /** `authorForRoute`, which answers rather than redirects. */
  author: () => Promise<RouteAuthor>;
  draft: (
    input: RationaleInput & { orgId: string; userId: string; knownIds: ReadonlySet<string> },
  ) => Promise<SuggestRationaleResult>;
}

const ITEM_COLUMNS =
  "id, type, cjmm_step, tags, version, status, content, answer_key, rationale, scoring";

const refused = (error: string): SuggestRationaleResult => ({ status: "refused", error });

interface StoredItem {
  id: string;
  type: string;
  cjmm_step: number | null;
  tags: string[];
  version: number;
  status: string;
  content: never;
  answer_key: never;
  rationale: never;
  scoring: never;
}

/** A case study step's record as a student sees it at that step, or null for anything else. */
async function stepRecord(supabase: ReadClient, itemId: string): Promise<EhrRecordView | null> {
  const place = await supabase
    .from("case_study_items")
    .select("position, case_study_id")
    .eq("item_id", itemId)
    .maybeSingle();
  const slot = place.data as { position?: unknown; case_study_id?: unknown } | null;
  if (place.error || !slot || typeof slot.case_study_id !== "string") return null;
  const position = Number(slot.position);
  if (!Number.isInteger(position) || position < 1 || position > 6) return null;
  const study = await supabase
    .from("case_studies")
    .select("ehr")
    .eq("id", slot.case_study_id)
    .maybeSingle();
  const parsed = ehrRecordSchema.safeParse((study.data as { ehr?: unknown } | null)?.ehr);
  // A record that cannot be read is not sent at all: too little is the safe mistake.
  if (study.error || !parsed.success) return null;
  return recordAtStep(parsed.data, position as CjmmStep);
}

export async function suggestRationaleFor(
  itemId: unknown,
  deps: SuggestDeps,
): Promise<SuggestRationaleResult> {
  if (typeof itemId !== "string" || !isUuid(itemId)) return refused(SUGGEST_ERRORS.notFound);
  if (!deps.enabled) return refused(SUGGEST_ERRORS.off);

  const author = await deps.author();
  if (author.status !== "ok") return refused(SUGGEST_ERRORS.notFound);
  // A workspace without access may read but not spend (#521).
  if (author.readOnly) return refused(SUGGEST_ERRORS.off);
  const supabase = author.supabase as unknown as ReadClient;

  // Authors read their own workspace's keys (ADR 0003); RLS gives anyone else no row.
  const read = await supabase.from("items").select(ITEM_COLUMNS).eq("id", itemId).maybeSingle();
  if (read.error) return refused(SUGGEST_ERRORS.failed);
  const row = read.data as StoredItem | null;
  if (!row || row.status === "archived") return refused(SUGGEST_ERRORS.notFound);

  const item = fromItemRow(row);
  if (!item.ok) return refused(SUGGEST_ERRORS.noKey);
  const editor = editorFor(row.id, row.type, storedItemOf(row));
  if (!editor) return refused(SUGGEST_ERRORS.noKey);
  const fields = rationaleFieldsOf(row.type, editor.initialValues);

  return deps.draft({
    orgId: author.orgId,
    userId: author.userId,
    item: item.value,
    record: await stepRecord(supabase, itemId),
    targets: emptyTargets(fields),
    knownIds: knownIdsOf(fields),
  });
}
