"use server";

import { redirect } from "next/navigation";
import type { FinishSignUpState } from "@/components/auth/FinishSignUpForm";
import { parseAccountName } from "@/lib/auth/displayName";
import { isInviteNext, needsGoogleSignUp, TERMS_ACCEPTED_KEY } from "@/lib/auth/googleSignIn";
import {
  afterSignUpPath,
  carriedClassCode,
  carriedNext,
  parseSignUpRole,
  setUpNewAccount,
} from "@/lib/auth/signUp";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

const ROLE_MISSING = "Choose whether you teach or are a student.";
const FINISH_FAILED = "Your account could not be finished just now. Try again in a moment.";

/**
 * The completion step a first-time Google account finishes on (#710): the same steps as the
 * sign-up form, minus the address and password Google has already settled.
 *
 * The account is the one this request's verified session belongs to, never an id from the form,
 * and only an account `needsGoogleSignUp` holds gets this far. The Terms are recorded first, in
 * `app_metadata` with the service role, and the token is refreshed so the proxy lets the account
 * go. Then `setUpNewAccount`, the same step open sign-up runs: the name saved and, for a teacher,
 * a workspace through `register_instructor`. A student goes on to join with the class code, and
 * someone with an invitation goes back to it and presses its own button, exactly as an email
 * sign-up does. If the Terms cannot be recorded nothing else is done.
 */
export async function finishGoogleSignUp(
  _previous: FinishSignUpState,
  formData: FormData,
): Promise<FinishSignUpState> {
  const supabase = await createSupabaseServerClient();
  const claims = (await supabase.auth.getClaims()).data?.claims;
  const userId = typeof claims?.sub === "string" ? claims.sub : null;
  if (!userId) redirect("/sign-in");
  if (!needsGoogleSignUp(claims)) redirect("/");

  const next = carriedNext(formData.get("next"));
  const invite = next !== null && isInviteNext(next);
  const role = invite ? null : parseSignUpRole(formData.get("role"));
  if (!invite && !role) return { status: "error", error: ROLE_MISSING, field: "role" };
  const name = parseAccountName(formData.get("displayName"));
  if (!name.ok) return { status: "error", error: name.error, field: "displayName" };

  const service = createSupabaseServiceClient();
  const accepted = await service.auth.admin.updateUserById(userId, {
    app_metadata: { [TERMS_ACCEPTED_KEY]: true },
  });
  if (accepted.error) {
    const { status, code } = accepted.error as { status?: number; code?: string };
    console.error("[google] recording the Terms failed", { status, code });
    return { status: "error", error: FINISH_FAILED, field: null };
  }
  await supabase.auth.refreshSession();

  // An invitation's own page makes the account a student or a teacher; here only the name is saved.
  const outcome = await setUpNewAccount(
    userId,
    { displayName: name.name, role: role ?? "student" },
    {
      saveName: async (id, displayName) =>
        await service.from("profiles").update({ display_name: displayName }).eq("id", id),
      registerInstructor: async (id, workspace) =>
        await service.rpc("register_instructor", { p_user: id, p_workspace: workspace }),
    },
  );
  // Outside any try, because redirect() works by throwing.
  redirect(invite ? next : afterSignUpPath(outcome, carriedClassCode(formData.get("code")), next));
}
