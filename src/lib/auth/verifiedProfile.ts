import { cache } from "react";
import type { Database } from "@/lib/supabase/database.types";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { readOwnProfileRow } from "./ownProfile";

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
}

/** The verified token alone: the request's client, and who it names (null for no session). */
export interface VerifiedClaims {
  supabase: ServerClient;
  userId: string | null;
  email: string;
}

/**
 * Who is signed in, verified: `getClaims` checks the token rather than trusting the cookie. Once
 * per server render, like `readVerifiedProfile`, which answers from it; a caller that needs only
 * the user id (the menu's owner check, the billing read) can start before the profile is back.
 */
export const readVerifiedClaims = cache(async (): Promise<VerifiedClaims> => {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return { supabase, userId: null, email: "" };
  const email = typeof data.claims.email === "string" ? data.claims.email : "";
  return { supabase, userId, email };
});

/**
 * Who is signed in, verified, and their profile: `getClaims` checks the token rather than trusting
 * the cookie, and the profile is read as that user. `readViewer` and `authorForRoute` both answer
 * from this, each with its own rules.
 *
 * React's `cache` keeps it for the current server render only (perf-audit #20), so a layout and its
 * page share one verification and one profile read per request instead of two. The profile row is
 * the request's one own-profile read (`readOwnProfileRow`), shared with the welcome and the account
 * profile; if that read fails, these three columns are read on their own, as before. Nothing
 * outlives the request. Outside a render (Route Handlers, Server Functions) every call reads
 * afresh, as before.
 */
export const readVerifiedProfile = cache(async (): Promise<VerifiedProfile> => {
  const { supabase, userId, email } = await readVerifiedClaims();
  if (!userId) return { supabase, userId: null, email: "", profile: null };

  const own = await readOwnProfileRow(supabase, userId);
  if (own.ok) {
    const profile = own.row
      ? { org_id: own.row.org_id, role: own.row.role, display_name: own.row.display_name }
      : null;
    return { supabase, userId, email, profile };
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("org_id, role, display_name")
    .eq("id", userId)
    .maybeSingle();
  return { supabase, userId, email, profile: profile ?? null };
});
