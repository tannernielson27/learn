import type { SupabaseClient } from "@supabase/supabase-js";
import type { CjmmStep } from "@/lib/ngn/types";
import type { Database, Json } from "@/lib/supabase/database.types";
import {
  planPublish,
  PUBLISH_DRAFTS_ERRORS,
  PUBLISH_LIMIT,
  stayLines,
  type DraftRow,
  type PlannedPublish,
} from "./bulkPublish";
import { isRateLimitedError, RATE_LIMIT_ERRORS } from "./rateLimit";

type Client = SupabaseClient<Database>;

const DRAFT_COLUMNS =
  "id, type, cjmm_step, tags, version, content, answer_key, rationale, scoring, answer_key_confirmed, ai_drafted";

export interface PublishDraftsOutcome {
  published: number;
  /** Why some drafts stayed, one line each. */
  refusals: string[];
  /** Whether "every draft" found more than one press publishes. */
  more: boolean;
  /** Whether nothing could be read at all. */
  failed: boolean;
}

interface DbError {
  code?: string;
}

/** A refused write in plain words; the rate limit stops the rest of the press. */
function writeRefusal(error: DbError): string {
  return isRateLimitedError(error) ? RATE_LIMIT_ERRORS.limited : PUBLISH_DRAFTS_ERRORS.failed;
}

async function readDrafts(
  client: Client,
  bankId: string,
  itemIds: readonly string[] | null,
): Promise<DraftRow[] | null> {
  let query = client
    .from("items")
    .select(DRAFT_COLUMNS)
    .eq("bank_id", bankId)
    .eq("status", "draft");
  if (itemIds) query = query.in("id", [...itemIds]);
  const { data, error } = await query
    .order("quiz_position")
    .order("created_at")
    .order("id")
    .limit(PUBLISH_LIMIT + 1);
  if (error || !data) return null;
  return data as unknown as DraftRow[];
}

/** The latest snapshot version of each item, and the step each case study step is pinned to. */
async function readBeside(
  client: Client,
  ids: readonly string[],
): Promise<{ versions: Map<string, number>; pins: Map<string, CjmmStep> } | null> {
  const [versionsRead, pinsRead] = await Promise.all([
    client
      .from("item_versions")
      .select("item_id, version")
      .in("item_id", [...ids]),
    client
      .from("case_study_items")
      .select("item_id, position")
      .in("item_id", [...ids]),
  ]);
  if (versionsRead.error || pinsRead.error) return null;
  const versions = new Map<string, number>();
  for (const row of versionsRead.data ?? []) {
    versions.set(row.item_id, Math.max(versions.get(row.item_id) ?? 0, row.version));
  }
  const pins = new Map<string, CjmmStep>();
  for (const row of pinsRead.data ?? []) pins.set(row.item_id, row.position as CjmmStep);
  return { versions, pins };
}

/**
 * Drafts whose stored row already is what publishing writes share one UPDATE per version: one
 * request, so one `publish` against the authoring limit (20260921200000 charges once per
 * transaction), as archiveSelection does for archives. The others are rewritten one by one, as
 * the editor's Publish does. Filtering on status 'draft' leaves a row that changed since it was
 * read alone.
 */
async function writeGroups(
  client: Client,
  bankId: string,
  planned: readonly PlannedPublish[],
): Promise<{ written: Set<string>; error?: string }> {
  const written = new Set<string>();
  const byVersion = new Map<number, string[]>();
  for (const entry of planned.filter((candidate) => candidate.unchanged)) {
    byVersion.set(entry.version, [...(byVersion.get(entry.version) ?? []), entry.id]);
  }
  for (const [version, ids] of byVersion) {
    const { data, error } = await client
      .from("items")
      .update({ status: "published", version })
      .eq("bank_id", bankId)
      .eq("status", "draft")
      .in("id", ids)
      .select("id");
    if (error) return { written, error: writeRefusal(error) };
    for (const row of data ?? []) written.add(row.id);
  }
  return { written };
}

async function writeOne(client: Client, bankId: string, entry: PlannedPublish) {
  const { row } = entry;
  return client
    .from("items")
    .update({
      content: row.content,
      answer_key: row.answer_key,
      rationale: row.rationale,
      scoring: row.scoring,
      tags: row.tags,
      cjmm_step: row.cjmm_step,
      version: entry.version,
      status: "published",
    })
    .eq("id", entry.id)
    .eq("bank_id", bankId)
    .eq("status", "draft")
    .select("id");
}

async function writeEach(
  client: Client,
  bankId: string,
  planned: readonly PlannedPublish[],
  written: Set<string>,
): Promise<string | undefined> {
  let failed = false;
  for (const entry of planned.filter((candidate) => !candidate.unchanged)) {
    const { data, error } = await writeOne(client, bankId, entry);
    if (isRateLimitedError(error)) return RATE_LIMIT_ERRORS.limited;
    if (error) failed = true;
    for (const row of data ?? []) written.add(row.id);
  }
  return failed ? PUBLISH_DRAFTS_ERRORS.failed : undefined;
}

/** Every published draft's snapshot, in one insert: one `save` against the limit. */
async function recordVersions(
  client: Client,
  orgId: string,
  published: readonly PlannedPublish[],
): Promise<boolean> {
  if (published.length === 0) return true;
  const { error } = await client.from("item_versions").insert(
    published.map((entry) => ({
      item_id: entry.id,
      org_id: orgId,
      version: entry.version,
      snapshot: JSON.parse(JSON.stringify(entry.item)) as Json,
      // Beside the snapshot, never in it: learn.v1 does not carry the marks (ADR 0018).
      ai_drafted: entry.aiDrafted,
    })),
  );
  return !error;
}

/**
 * Publishes the quiz's drafts, the given ones or (itemIds null) every one, at most PUBLISH_LIMIT
 * a press, under the caller's RLS. Every rule the database keeps on a publish still holds: the
 * archive trigger, `items_guard_variant_marks` and the authoring limit all run on these writes.
 */
export async function publishDrafts(
  client: Client,
  args: { bankId: string; orgId: string; itemIds: readonly string[] | null },
): Promise<PublishDraftsOutcome> {
  const nothing = { published: 0, refusals: [], more: false };
  const read = await readDrafts(client, args.bankId, args.itemIds);
  if (!read) return { ...nothing, failed: true };
  const more = read.length > PUBLISH_LIMIT;
  const drafts = read.slice(0, PUBLISH_LIMIT);
  if (drafts.length === 0) return { ...nothing, failed: false };

  const beside = await readBeside(
    client,
    drafts.map((draft) => draft.id),
  );
  if (!beside) return { ...nothing, failed: true };
  const plan = planPublish(drafts, beside.versions, beside.pins);
  const refusals = stayLines(plan.stays);

  const grouped = await writeGroups(client, args.bankId, plan.publish);
  const eachError = grouped.error
    ? grouped.error
    : await writeEach(client, args.bankId, plan.publish, grouped.written);
  if (eachError) refusals.push(eachError);

  const published = plan.publish.filter((entry) => grouped.written.has(entry.id));
  if (!(await recordVersions(client, args.orgId, published))) {
    refusals.push(PUBLISH_DRAFTS_ERRORS.history);
  }
  if (more) refusals.push(PUBLISH_DRAFTS_ERRORS.more);
  return { published: published.length, refusals, more, failed: false };
}
