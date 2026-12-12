"use server";

import { revalidatePath } from "next/cache";
import {
  parsePublishRequest,
  PUBLISH_DRAFTS_ERRORS,
  publishSummary,
  type PublishDraftsState,
} from "@/lib/authoring/bulkPublish";
import { publishDrafts } from "@/lib/authoring/bulkPublishData";
import { isUuid } from "@/lib/authoring/ids";
import { checkRateLimit } from "@/lib/authoring/rateLimit";
import { requireWriter } from "@/lib/authoring/writer";

/**
 * The quiz page's Publish all drafts and Publish selected: one request that publishes every draft
 * that passes the editor's publish check, and says how many stayed and why. Asks the publish limit
 * first, like the editor's Publish; the writes themselves are charged by the database.
 */
export async function publishDraftsAction(
  bankId: string,
  _previous: PublishDraftsState,
  formData: FormData,
): Promise<PublishDraftsState> {
  if (!isUuid(bankId)) {
    return { status: "error", error: "That quiz no longer exists.", refusals: [] };
  }
  const request = parsePublishRequest(formData);
  if (!request.ok) return { status: "error", error: request.error, refusals: [] };

  const { supabase, orgId } = await requireWriter(`/author/banks/${bankId}`);
  const limit = await checkRateLimit(supabase, "publish");
  if (!limit.ok) return { status: "error", error: limit.error, refusals: [] };

  const outcome = await publishDrafts(supabase, {
    bankId,
    orgId,
    itemIds: request.all ? null : request.itemIds,
  });
  if (outcome.failed) {
    return { status: "error", error: PUBLISH_DRAFTS_ERRORS.failed, refusals: [] };
  }
  if (outcome.published === 0) {
    const nothingThere = outcome.refusals.length === 0;
    return {
      status: "error",
      error: nothingThere ? PUBLISH_DRAFTS_ERRORS.none : publishSummary(0),
      refusals: outcome.refusals,
    };
  }
  revalidatePath(`/author/banks/${bankId}`);
  revalidatePath("/author/items/[itemId]", "page");
  return { status: "done", message: publishSummary(outcome.published), refusals: outcome.refusals };
}
