"use server";

import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/owner/gate";
import { OWNER_SIGN_IN_PATH } from "@/lib/owner/paths";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Sign in again (ADR 0021 §5): ends this browser's session, so the sign-in page does not send a
 * signed-in visitor straight back, and goes to sign-in with `next` set to the People page. The
 * fresh sign-in is what lets the owner's actions through. Only an owner reaches it; anyone else
 * gets not found.
 */
export async function signInAgainAction(): Promise<never> {
  await requireOwner();
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect(OWNER_SIGN_IN_PATH);
}
