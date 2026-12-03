"use server";

import { redirect } from "next/navigation";
import { spendConfirmLink, spendEmailChangeLink } from "@/lib/auth/confirm";
import { sendEmailChangedNotice, type ChangedAccount } from "@/lib/auth/emailChange";
import {
  afterConfirming,
  endEarlierAccess,
  markEmailConfirmed,
} from "@/lib/auth/emailConfirmation";
import { forgetOldAddress } from "@/lib/supabase/emailChange";
import { confirmedDeps, earlierAccessDeps, signedInUserId } from "@/lib/supabase/emailConfirmed";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signedInTarget } from "@/lib/supabase/signedInHome";

/**
 * The "Continue to LeaRN" button on `/auth/confirm` (#305): the only place a sign-in link is
 * used. A POST, so a mail scanner that opens the link to inspect it spends nothing, and a Server
 * Function, so Next refuses a post whose Origin is not this site.
 */
export async function confirmSignIn(formData: FormData): Promise<void> {
  const supabase = await createSupabaseServerClient();
  if (formData.get("type") === "email_change") return confirmEmailChange(supabase, formData);
  // Read before the link replaces it: who this browser was signed in as, if anyone.
  const before = await signedInUserId(supabase);
  const link = await spendConfirmLink(
    {
      token_hash: formData.get("token_hash"),
      type: formData.get("type"),
      next: formData.get("next"),
    },
    (params) => supabase.auth.verifyOtp(params),
  );
  // A link that worked is the proof the address is theirs; one that failed proves nothing.
  if (!link.ok) redirect(link.target);
  const confirmed = await markEmailConfirmed(confirmedDeps(supabase));
  // Confirmed from a browser that was not signed in to the account: whoever made it is shut out.
  await endEarlierAccess(confirmed, before, earlierAccessDeps(supabase));
  // #363: with nowhere asked for, their own home rather than authoring and a bounce.
  redirect(afterConfirming(confirmed, before, await signedInTarget(supabase, link.target)));
}

/**
 * One of a sign-in email change's two links (#704). The first answers with no session and changes
 * nothing yet; the second changes the address and signs this browser in to the account. Then the
 * account's other devices are signed out (ADR 0022 §3) and the old address is told.
 */
async function confirmEmailChange(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  formData: FormData,
): Promise<never> {
  const link = await spendEmailChangeLink(
    { token_hash: formData.get("token_hash"), type: "email_change", next: formData.get("next") },
    (params) => supabase.auth.verifyOtp(params),
  );
  if (link.outcome === "done") {
    const user = link.user as ChangedAccount | null;
    await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
    if (user?.id) await sendEmailChangedNotice(user, { forget: forgetOldAddress(user.id) });
  }
  // Outside any try, because redirect() works by throwing.
  redirect(link.target);
}
