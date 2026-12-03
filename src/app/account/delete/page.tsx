import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/auth/AuthFrame";
import { DeleteAccountScreen } from "@/components/account/DeleteAccountScreen";
import { PendingDeletionScreen } from "@/components/account/PendingDeletionScreen";
import {
  DELETE_ACCOUNT_PATH,
  deleteAfterIfAskedNow,
  type DeletionPreview,
} from "@/lib/account/deletion";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { readVerifiedProfile } from "@/lib/auth/verifiedProfile";
import { readViewer } from "@/lib/classes/viewer";
import { createAccountDeletionStore } from "@/lib/supabase/accountDeletion";
import { signOut } from "@/app/author/actions";
import { cancelDeletionAction, requestDeletionAction } from "./actions";

export const metadata: Metadata = { title: "Delete your account" };

/**
 * Delete your account (#708). Two screens on one address: what deleting means for this person and
 * the form, or, for an account already waiting, the date and Cancel deletion. Every other page
 * sends a waiting account here (`readViewer`, `authorForRoute`), so this is also what signing in
 * to one shows.
 */
export default async function DeleteAccountPage({ searchParams }: PageProps<"/account/delete">) {
  const params = await searchParams;
  const viewer = await readViewer({ allowPendingDeletion: true });
  if (viewer.status === "signed_out") {
    redirect(`/sign-in?next=${encodeURIComponent(DELETE_ACCOUNT_PATH)}`);
  }
  const { deletionPendingAfter } = await readVerifiedProfile();

  if (deletionPendingAfter) {
    return (
      <AuthFrame>
        <PendingDeletionScreen
          deleteAfter={deletionPendingAfter}
          cancelAction={cancelDeletionAction}
          signOutAction={signOut}
          cancelFailed={params.cancel === "failed"}
        />
      </AuthFrame>
    );
  }

  const demo = readDemoAccount()?.email === viewer.email.toLowerCase();
  let preview: DeletionPreview | null = null;
  try {
    preview = await createAccountDeletionStore(viewer.supabase).preview();
  } catch (error) {
    console.error("[account] the deletion preview could not be read", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }

  return (
    <AuthFrame>
      <DeleteAccountScreen
        email={viewer.email}
        preview={preview}
        demo={demo}
        deleteAfter={deleteAfterIfAskedNow()}
        action={requestDeletionAction}
      />
    </AuthFrame>
  );
}
