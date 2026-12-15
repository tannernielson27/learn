import { cache } from "react";
import type { Database } from "@/lib/supabase/database.types";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export interface VerifiedProfile {
  supabase: ServerClient;
  /** The verified token's `sub`, or null for a request with no session. */
  userId: string | null;
  email: string;
  /** The viewer's own profile row, which RLS lets them read; null when there is none. */
  profile: Pick<
    Database["public"]["Tables"]["profiles"]["Row"],
    "org_id" | "role" | "display_name"
  > | null;
  /**
   * When this account asked to be deleted and has not cancelled (#708): the moment it may go.
   * Null otherwise, and whenever the read fails (before migration 20261208000400, for one).
   */
  deletionPendingAfter: Date | null;
}

type Client = VerifiedProfile["supabase"];

/**
 * The account's own pending deletion (#708), through RLS ("people read their own deletion").
 * Never throws: an error reads as "none", so a database without the table changes nothing.
 */
async function readPendingDeletion(supabase: Client, userId: string): Promise<Date | null> {
  try {
    const { data, error } = await supabase
      .from("account_deletions")
      .select("delete_after")
      .is("cancelled_at", null)
      .eq("profile_id", userId)
      .maybeSingle();
    if (error || !data?.delete_after) return null;
    const after = new Date(data.delete_after);
    return Number.isNaN(after.getTime()) ? null : after;
  } catch {
    return null;
  }
}

/**
 * Who is signed in, verified, and their profile: `getClaims` checks the token rather than trusting
 * the cookie, and the profile is read as that user. `readViewer` and `authorForRoute` both answer
 * from this, each with its own rules.
 *
 * It also reads whether the account is waiting to be deleted (#708), in parallel with the profile:
 * `readViewer` and `authorForRoute` send such an account to `/account/delete` from every page.
 *
 * React's `cache` keeps it for the current server render only (perf-audit #20), so a layout and its
 * page share one verification and one profile read per request instead of two. Nothing outlives
 * the request. Outside a render (Route Handlers, Server Functions) every call reads afresh, as
 * before.
 */
export const readVerifiedProfile = cache(async (): Promise<VerifiedProfile> => {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) {
    return { supabase, userId: null, email: "", profile: null, deletionPendingAfter: null };
  }

  const [{ data: profile }, deletionPendingAfter] = await Promise.all([
    supabase.from("profiles").select("org_id, role, display_name").eq("id", userId).maybeSingle(),
    readPendingDeletion(supabase, userId),
  ]);
  const email = typeof data.claims.email === "string" ? data.claims.email : "";
  return { supabase, userId, email, profile: profile ?? null, deletionPendingAfter };
});
