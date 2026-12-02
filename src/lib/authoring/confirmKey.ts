import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isUuid } from "./ids";
import { isRateLimitedError, RATE_LIMIT_ERRORS } from "./rateLimit";

type Client = SupabaseClient<Database>;

export const CONFIRM_KEY_ERRORS = {
  gone: "This question no longer exists.",
  failed: "The answer key could not be confirmed. Try again.",
} as const;

export type ConfirmKeyResult = { ok: true } | { ok: false; error: string };

/**
 * Confirm answer key (#623, ADR 0018 rule 3): the teacher's one deliberate action that makes a
 * variant's key their own. It writes `items.answer_key_confirmed` and nothing else, so it never
 * saves or publishes the question; and nothing else writes that column to true, so opening,
 * editing or saving never confirms. RLS decides whether the caller may write the row; an archived
 * question is left as it is (the database refuses to change one anyway).
 */
export async function confirmAnswerKeyOf(
  client: Client,
  itemId: string,
): Promise<ConfirmKeyResult> {
  if (!isUuid(itemId)) return { ok: false, error: CONFIRM_KEY_ERRORS.gone };
  const { data, error } = await client
    .from("items")
    .update({ answer_key_confirmed: true })
    .eq("id", itemId)
    .neq("status", "archived")
    .select("id");
  if (isRateLimitedError(error)) return { ok: false, error: RATE_LIMIT_ERRORS.limited };
  if (error) return { ok: false, error: CONFIRM_KEY_ERRORS.failed };
  if (!data || data.length === 0) return { ok: false, error: CONFIRM_KEY_ERRORS.gone };
  return { ok: true };
}
