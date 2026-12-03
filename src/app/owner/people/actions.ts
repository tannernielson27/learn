"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { isUuid } from "@/lib/authoring/ids";
import { addPerson } from "@/lib/owner/addPerson";
import { parseAddPersonForm } from "@/lib/owner/addPersonForm";
import {
  DESTINATIONS,
  RESEND_MESSAGES,
  type AddPersonState,
  type ResendInviteState,
} from "@/lib/owner/addPersonState";
import { OWNER_LIMIT_MESSAGES, takeOwnerAdd } from "@/lib/owner/addLimit";
import { requireRecentOwner } from "@/lib/owner/gate";
import { sendOwnerInviteEmail, type OwnerInvitee } from "@/lib/owner/inviteEmail";
import { OWNER_PEOPLE_PATH } from "@/lib/owner/paths";
import { createOwnerStore } from "@/lib/supabase/owner";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * The People page's Server Functions (#687): Add a person, and Send again for an invitation that
 * did not go. #688 adds the per-person actions beside these.
 *
 * Each one starts with `requireRecentOwner`: a platform owner (anyone else gets not found) who
 * signed in within the last 15 minutes (anyone else is sent to sign in again). Who is asking is the
 * verified token's id, never anything in the form. Then the owner's rate limit, 30 an hour,
 * failing closed. The service role is built inside the calls, so a deployment without a secret
 * key answers "could not be added", not a crashed page.
 */

function service() {
  return createSupabaseServiceClient();
}

async function inviteSender(ownerId: string): Promise<(person: OwnerInvitee) => Promise<boolean>> {
  const requestHeaders = await headers();
  return (person) =>
    sendOwnerInviteEmail(person, ownerId, {
      requestHeaders,
      generateLink: (params) => service().auth.admin.generateLink(params),
    });
}

/** Add a person: makes or finds the account, puts it where the owner chose, emails them. */
export async function addPersonAction(
  _previous: AddPersonState,
  formData: FormData,
): Promise<AddPersonState> {
  const owner = await requireRecentOwner();
  const parsed = parseAddPersonForm(formData);
  if (!parsed.ok) return { status: "error", field: parsed.field, message: parsed.message };

  const allowance = await takeOwnerAdd(owner.userId);
  if (allowance !== "ok") return { status: "error", message: OWNER_LIMIT_MESSAGES[allowance] };

  const sendInvite = await inviteSender(owner.userId);
  const result = await addPerson(owner.userId, parsed.value, {
    createUser: (params) => service().auth.admin.createUser(params),
    deleteUser: (userId) => service().auth.admin.deleteUser(userId),
    addPerson: (input) => createOwnerStore(service()).addPerson(input),
    sendInvite,
  });
  revalidatePath(OWNER_PEOPLE_PATH);
  return result;
}

/**
 * Send again: the invitation for a person the page has just added, whose first email did not go.
 * The address is read from the account by its id, never from the form; the destination posted
 * only picks the email's wording.
 */
export async function sendInviteAgainAction(
  _previous: ResendInviteState,
  formData: FormData,
): Promise<ResendInviteState> {
  const owner = await requireRecentOwner();
  const profileId = formData.get("profile_id");
  if (typeof profileId !== "string" || !isUuid(profileId)) {
    return { status: "error", message: RESEND_MESSAGES.notFound };
  }
  const destination =
    DESTINATIONS.find((value) => value === formData.get("destination")) ??
    "shared_workspace_teacher";

  const allowance = await takeOwnerAdd(owner.userId);
  if (allowance !== "ok") return { status: "error", message: OWNER_LIMIT_MESSAGES[allowance] };

  let email: string | null = null;
  try {
    const { data, error } = await service().auth.admin.getUserById(profileId);
    email = error ? null : (data.user?.email ?? null);
  } catch (error) {
    console.error("[owner] reading the account to send again failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
  if (!email) return { status: "error", message: RESEND_MESSAGES.notFound };

  const sendInvite = await inviteSender(owner.userId);
  const sent = await sendInvite({ profileId, email, destination });
  revalidatePath(OWNER_PEOPLE_PATH);
  return sent ? { status: "sent" } : { status: "error", message: RESEND_MESSAGES.failed };
}
