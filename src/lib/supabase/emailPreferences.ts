import type { SupabaseClient } from "@supabase/supabase-js";
import { EMAIL_CATEGORIES, type EmailCategory } from "@/lib/email/kinds";
import type { Database } from "./database.types";

/**
 * A person's email switches (#707, migration 20261208000300_email_preferences). One boolean
 * column per optional category, named as the category; no row means every switch is on.
 *
 * `readEmailPreferences` and `saveEmailPreferences` run as the signed-in person, through their own
 * client: RLS (own row only) and the column grants are the boundary. `setEmailPreferenceAsService`
 * is the unsubscribe route's, after it has checked the signed link: it has no session.
 *
 * Errors name the step and the Postgres code and nothing else.
 */

type Client = SupabaseClient<Database>;

export type EmailPreferences = { readonly [C in EmailCategory]: boolean };

export const DEFAULT_EMAIL_PREFERENCES: EmailPreferences = Object.freeze(
  Object.fromEntries(EMAIL_CATEGORIES.map((category) => [category, true])) as {
    [C in EmailCategory]: boolean;
  },
);

function failure(step: string, error: { code?: string }): Error {
  return new Error(`${step}: ${error.code ?? "unknown"}`);
}

/** This person's switches; every one on when they have never changed one. */
export async function readEmailPreferences(
  client: Client,
  userId: string,
): Promise<EmailPreferences> {
  const { data, error } = await client
    .from("email_preferences")
    .select("assignment_reminders")
    .eq("profile_id", userId)
    .maybeSingle();
  if (error) throw failure("email_preferences read", error);
  return { ...DEFAULT_EMAIL_PREFERENCES, ...(data ?? {}) };
}

/** Saves every switch for this person, making their row the first time. */
export async function saveEmailPreferences(
  client: Client,
  userId: string,
  preferences: EmailPreferences,
): Promise<void> {
  const { error } = await client
    .from("email_preferences")
    .upsert({ profile_id: userId, ...preferences }, { onConflict: "profile_id" });
  if (error) throw failure("email_preferences save", error);
}

/** Switches one category on or off for an account, as the service role. Says nothing either way. */
export async function setEmailPreferenceAsService(
  service: Client,
  userId: string,
  category: EmailCategory,
  enabled: boolean,
): Promise<void> {
  const { error } = await service.rpc("set_email_preference", {
    p_profile_id: userId,
    p_category: category,
    p_enabled: enabled,
  });
  if (error) throw failure("set_email_preference", error);
}
