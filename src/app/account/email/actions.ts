"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { CancelEmailChangeState } from "@/components/account/CancelEmailChangeForm";
import type { EmailChangeState } from "@/components/account/EmailChangeForm";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { cancelEmailChange, hasPasswordSignIn, startEmailChange } from "@/lib/auth/emailChange";
import { readViewer, type SignedInViewer } from "@/lib/classes/viewer";
import { cancelEmailChangeDeps, startEmailChangeDeps } from "@/lib/supabase/emailChange";

async function signedInViewer(): Promise<SignedInViewer> {
  const viewer = await readViewer();
  if (viewer.status === "signed_out") {
    redirect(`/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  }
  return viewer;
}

function isDemo(viewer: SignedInViewer): boolean {
  return readDemoAccount()?.email === viewer.email.toLowerCase();
}

/**
 * Starts a change of the signed-in person's sign-in email (#704): the current password, then a
 * link to each address. The address and account are the verified session's; the form chooses only
 * the new address. See `startEmailChange`.
 */
export async function requestEmailChange(
  _previous: EmailChangeState,
  formData: FormData,
): Promise<EmailChangeState> {
  const viewer = await signedInViewer();
  const demo = isDemo(viewer);
  // The identities say whether the account has a password at all (#710: Google only).
  const user = demo ? null : (await viewer.supabase.auth.getUser()).data.user;
  const result = await startEmailChange(
    {
      userId: viewer.userId,
      email: viewer.email,
      demo,
      hasPassword: user ? hasPasswordSignIn(user) : true,
    },
    formData,
    startEmailChangeDeps(await headers(), viewer.userId),
  );
  if (!result.ok) {
    return result.field
      ? { status: "error", error: result.error, field: result.field }
      : { status: "error", error: result.error };
  }
  // The section reads the pending change again and shows the wait.
  refresh();
  return { status: "sent", newEmail: result.newEmail };
}

/** Cancel on a pending change (#704): both links stop working; the address stays. */
export async function cancelPendingEmailChange(): Promise<CancelEmailChangeState> {
  const viewer = await signedInViewer();
  const result = await cancelEmailChange(
    isDemo(viewer),
    cancelEmailChangeDeps(viewer.supabase, viewer.userId),
  );
  if (!result.ok) return { status: "error", error: result.error };
  refresh();
  return { status: "cancelled" };
}
