import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { profileFromRow } from "./profile";
import type { AccountProfile } from "./profileOptions";

type Client = SupabaseClient<Database>;
type ProfileUpdate = Database["public"]["Tables"]["profiles"]["Update"];

/** The profile's columns (#703), named: never `*`. */
export const PROFILE_COLUMNS =
  "school_name, program_type, student_count, time_zone, profile_prompted_at";

/**
 * The caller's own profile fields, read through their own client, which RLS ("users read their
 * own profile") limits to their row. Null when the read fails: until
 * `20261208000100_account_profile` is applied the columns are not there, and the pages then
 * leave the fields and the one-time question out rather than fail.
 */
export async function readAccountProfile(
  client: Client,
  userId: string,
): Promise<AccountProfile | null> {
  const { data, error } = await client
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    console.error("[account] the profile could not be read", { code: error.code });
    return null;
  }
  return profileFromRow(data);
}

/**
 * Writes the caller's own profile fields. The row is the session's own: RLS ("users rename
 * themselves") and the column grant are the boundary, and the id is the verified session's, never
 * one a form carried. True only when exactly that row changed. What was typed is never logged.
 */
export async function writeOwnProfile(
  client: Client,
  userId: string,
  values: ProfileUpdate,
): Promise<boolean> {
  const { data, error } = await client
    .from("profiles")
    .update(values)
    .eq("id", userId)
    .select("id");
  if (error || data?.length !== 1) {
    const { status, code } = (error ?? {}) as { status?: number; code?: string };
    console.error("[account] the profile was not saved", { status, code, rows: data?.length ?? 0 });
    return false;
  }
  return true;
}
