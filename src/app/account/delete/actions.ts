"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { takeAccountDelete } from "@/lib/account/deleteLimit";
import {
  cancelAccountDeletion,
  requestAccountDeletion,
  type DeleteAccountState,
} from "@/lib/account/deleteRequest";
import { DELETE_ACCOUNT_PATH } from "@/lib/account/deletion";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { landingEntry } from "@/lib/auth/landing";
import { readViewer } from "@/lib/classes/viewer";
import { sendLoggedEmail } from "@/lib/email/send";
import { canonicalSiteOrigin } from "@/lib/http/siteOrigin";
import { createAccountDeletionStore } from "@/lib/supabase/accountDeletion";

const SIGN_IN_HERE = `/sign-in?next=${encodeURIComponent(DELETE_ACCOUNT_PATH)}`;

/**
 * "Delete my account in 14 days" (#708). Who is asking is the verified session, never the form;
 * the database acts for `auth.uid()` alone. On success the person lands on the screen that shows
 * the date and offers Cancel deletion.
 */
export async function requestDeletionAction(
  _previous: DeleteAccountState,
  formData: FormData,
): Promise<DeleteAccountState> {
  const viewer = await readViewer({ allowPendingDeletion: true });
  if (viewer.status === "signed_out") redirect(SIGN_IN_HERE);

  const requestHeaders = await headers();
  const state = await requestAccountDeletion(formData, {
    userId: viewer.userId,
    email: viewer.email,
    demo: readDemoAccount()?.email === viewer.email.toLowerCase(),
    take: (userId) => takeAccountDelete(userId),
    store: () => createAccountDeletionStore(viewer.supabase),
    send: () => (email) => sendLoggedEmail(email),
    link: () => new URL(DELETE_ACCOUNT_PATH, canonicalSiteOrigin(requestHeaders)).toString(),
  });
  if (state.status === "requested") redirect(DELETE_ACCOUNT_PATH);
  return state;
}

/** "Cancel deletion": everything comes back, and the person goes on to their own home. */
export async function cancelDeletionAction(): Promise<never> {
  const viewer = await readViewer({ allowPendingDeletion: true });
  if (viewer.status === "signed_out") redirect(SIGN_IN_HERE);

  const result = await cancelAccountDeletion(createAccountDeletionStore(viewer.supabase));
  if (!result.ok) redirect(`${DELETE_ACCOUNT_PATH}?cancel=failed`);
  redirect(landingEntry(viewer).href);
}
