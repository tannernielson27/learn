import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import type { Database } from "@/lib/supabase/database.types";

type Client = SupabaseClient<Database>;
type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];

/** The account profile's columns (#703), named: never `*`. */
export const PROFILE_COLUMNS =
  "school_name, program_type, student_count, time_zone, profile_prompted_at";

/**
 * Every column of the caller's own profile that a teacher request reads: the session check's
 * (`readVerifiedProfile`), the welcome's (`readTeacherWelcomeState`) and the account profile's
 * (`readAccountProfile`). Named: never `*`.
 */
export const OWN_PROFILE_COLUMNS =
  `org_id, role, display_name, onboarded_at, ${PROFILE_COLUMNS}` as const;

export type OwnProfileRow = Pick<
  ProfileRow,
  | "org_id"
  | "role"
  | "display_name"
  | "onboarded_at"
  | "school_name"
  | "program_type"
  | "student_count"
  | "time_zone"
  | "profile_prompted_at"
>;

/** The row (null when there is none), or `ok: false` when the read failed. */
export type OwnProfileRead = { ok: true; row: OwnProfileRow | null } | { ok: false };

/**
 * The caller's own profile row, read once per server render (compute pass 2026-12): the session
 * check, the welcome and the account profile each asked for their own columns, so the library home
 * read the same row three times. RLS ("users read their own profile") limits it to the caller's row.
 *
 * Keyed on the request's client and the verified user id, so nothing outlives the request; outside
 * a render (Route Handlers, Server Functions) every call reads afresh. A failed read is not an
 * answer: each caller then reads its own columns exactly as before, so a database that lacks a
 * later column (`20261208000100_account_profile`) still answers the session check.
 */
export const readOwnProfileRow = cache(
  async (client: Client, userId: string): Promise<OwnProfileRead> => {
    const { data, error } = await client
      .from("profiles")
      .select(OWN_PROFILE_COLUMNS)
      .eq("id", userId)
      .maybeSingle();
    if (error) return { ok: false };
    return { ok: true, row: (data as OwnProfileRow | null) ?? null };
  },
);
