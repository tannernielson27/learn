import { DELETE_ACCOUNT_PATH } from "@/lib/account/deletion";
import { afterSignInPath } from "@/lib/auth/landing";
import { DEFAULT_AFTER_SIGN_IN } from "@/lib/auth/nextPath";
import type { createSupabaseServerClient } from "./server";

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/**
 * `afterSignInPath` for an account whose verified id the caller already holds: `target`, with the
 * default swapped for that person's own home.
 *
 * The role is read only when it can matter, which is when nowhere was asked for. It comes from the
 * account's own profile row, as `readViewer` reads it. Never throws: if the role cannot be read
 * the default stands, and authoring sends them on as it always has.
 */
export async function homeForAccount(
  supabase: Pick<ServerClient, "from">,
  userId: string,
  target: string,
): Promise<string> {
  if (target !== DEFAULT_AFTER_SIGN_IN) return target;
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .maybeSingle();
    if (error) return target;
    return afterSignInPath(target, data?.role ?? null);
  } catch {
    return target;
  }
}

/**
 * Whether the account asked to be deleted and has not cancelled (#708), through its own row.
 * Never throws: an error (a database without the table, for one) reads as no.
 */
export async function deletionPending(
  supabase: Pick<ServerClient, "from">,
  userId: string,
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from("account_deletions")
      .select("delete_after")
      .is("cancelled_at", null)
      .eq("profile_id", userId)
      .maybeSingle();
    return !error && Boolean(data?.delete_after);
  } catch {
    return false;
  }
}

/**
 * `homeForAccount` for the cookie client that has just signed someone in (#363): the path to
 * redirect to, by the id the verified token carries. Never throws.
 *
 * #708: an account waiting to be deleted goes to `/account/delete` wherever it asked to go, so
 * signing in shows the date and Cancel deletion first. That is one read of its own row, on top
 * of the role read when nowhere was asked for.
 */
export async function signedInTarget(supabase: ServerClient, target: string): Promise<string> {
  try {
    const userId = (await supabase.auth.getClaims()).data?.claims?.sub;
    if (typeof userId !== "string") return target;
    if (await deletionPending(supabase, userId)) return DELETE_ACCOUNT_PATH;
    return await homeForAccount(supabase, userId, target);
  } catch {
    return target;
  }
}
