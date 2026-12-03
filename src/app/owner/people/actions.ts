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
import { sendOwnerAccountLink } from "@/lib/owner/accountLinkEmail";
import { OWNER_LIMIT_MESSAGES, takeOwnerAdd } from "@/lib/owner/addLimit";
import { requireOwner, requireRecentOwner } from "@/lib/owner/gate";
import { runFreeAccessAction, sendFreeAccessEmail, type GrantPerson } from "@/lib/owner/freeAccess";
import {
  parseFreeAccessForm,
  type FreeAccessAnswer,
  type FreeAccessState,
} from "@/lib/owner/freeAccessState";
import { describeHistory } from "@/lib/owner/history";
import { sendOwnerInviteEmail, type OwnerInvitee } from "@/lib/owner/inviteEmail";
import { OWNER_PEOPLE_PATH } from "@/lib/owner/paths";
import {
  HISTORY_FAILED,
  isPersonAction,
  type PersonActionAnswer,
  type PersonActionState,
  type PersonHistoryState,
} from "@/lib/owner/personActionState";
import {
  PERSON_ACTION_MESSAGES,
  runPersonAction,
  type ActionPerson,
} from "@/lib/owner/personActions";
import { createOwnerStore } from "@/lib/supabase/owner";
import { createOwnerActionStore } from "@/lib/supabase/ownerActions";
import { createOwnerGrantStore } from "@/lib/supabase/ownerGrants";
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
 *
 * #688's per-person actions (`personAction`) work the same way, each behind a confirm step on the
 * page and each written to the audit log; a person's History (`personHistoryAction`) is reading,
 * so it needs an owner but no recent sign-in.
 *
 * #689's free access (`freeAccessAction`): Give free access, Give a Program, Extend and Revoke,
 * the same way again: recent sign-in, the owner's rate limit, a confirm step, and an audit row
 * the database writes with the change.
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

const ROLES = new Set(["instructor", "admin", "student"]);

/** The person on a row, by id: their address from Auth, their name and role from the profile. */
async function readPerson(profileId: string): Promise<ActionPerson | null> {
  const client = service();
  const [{ data: account, error: accountError }, { data: profile, error: profileError }] =
    await Promise.all([
      client.auth.admin.getUserById(profileId),
      client.from("profiles").select("role, display_name").eq("id", profileId).maybeSingle(),
    ]);
  if (accountError || profileError) {
    throw new Error(`reading the person: ${profileError?.code ?? accountError?.status ?? "auth"}`);
  }
  const email = account.user?.email;
  if (!email) return null;
  const role = profile?.role && ROLES.has(profile.role) ? profile.role : null;
  return { profileId, email, displayName: profile?.display_name ?? null, role };
}

/**
 * One per-person action on the People page (#688): Resend invite, Send sign-in link, Send
 * password reset, Make admin, Make teacher, Remove from the shared workspace, Clear do-not-send.
 * The form posts `action` and `profile_id`, and for Resend invite the `destination` its wording
 * follows; whom it is for is read from the account by that id, never from the form.
 */
export async function personAction(
  _previous: PersonActionState,
  formData: FormData,
): Promise<PersonActionAnswer> {
  const owner = await requireRecentOwner();
  const action = formData.get("action");
  const profileId = formData.get("profile_id");
  if (!isPersonAction(action)) {
    return { status: "error", action: "sign_in_link", message: PERSON_ACTION_MESSAGES.failed };
  }
  if (typeof profileId !== "string" || !isUuid(profileId)) {
    return { status: "error", action, message: PERSON_ACTION_MESSAGES.notFound };
  }

  let state: PersonActionAnswer;
  if (action === "resend_invite") {
    state = await resendInvite(owner.userId, profileId, formData);
  } else {
    const requestHeaders = await headers();
    state = await runPersonAction(owner.userId, action, profileId, {
      takeLimit: () => takeOwnerAdd(owner.userId),
      readPerson,
      store: () => createOwnerActionStore(service()),
      sendLink: (kind, person) =>
        sendOwnerAccountLink(kind, person, owner.userId, {
          requestHeaders,
          generateLink: (params) => service().auth.admin.generateLink(params),
        }),
    });
  }
  revalidatePath(OWNER_PEOPLE_PATH);
  return state;
}

/**
 * Resend invite: #687's Send again, recorded first. If the audit row cannot be written, nothing
 * is sent.
 */
async function resendInvite(
  ownerId: string,
  profileId: string,
  formData: FormData,
): Promise<PersonActionAnswer> {
  const destination =
    DESTINATIONS.find((value) => value === formData.get("destination")) ??
    "shared_workspace_teacher";
  try {
    await createOwnerActionStore(service()).recordAudit({
      owner: ownerId,
      action: "owner_resend_invite",
      subject: profileId,
      detail: { destination },
    });
  } catch (error) {
    console.error("[owner] recording the resend failed", {
      error: error instanceof Error ? error.message.slice(0, 120) : "unknown",
    });
    return { status: "error", action: "resend_invite", message: PERSON_ACTION_MESSAGES.failed };
  }
  const sent = await sendInviteAgainAction({ status: "idle" }, formData);
  return sent.status === "sent"
    ? { status: "done", action: "resend_invite", message: "The invitation is on its way again." }
    : {
        status: "error",
        action: "resend_invite",
        message: sent.status === "error" ? sent.message : PERSON_ACTION_MESSAGES.failed,
      };
}

/** A person's History: their emails and audit events, newest first, as sentences. */
export async function personHistoryAction(profileId: string): Promise<PersonHistoryState> {
  const owner = await requireOwner();
  if (typeof profileId !== "string" || !isUuid(profileId)) {
    return { status: "error", message: HISTORY_FAILED };
  }
  try {
    const rows = await createOwnerActionStore(service()).history(owner.userId, profileId);
    return { status: "loaded", entries: describeHistory(rows) };
  } catch (error) {
    console.error("[owner] reading the history failed", {
      error: error instanceof Error ? error.message.slice(0, 120) : "unknown",
    });
    return { status: "error", message: HISTORY_FAILED };
  }
}

/**
 * The person on a row, for free access: their address from Auth, their workspace from the
 * profile, and whether they started it (`orgs.founder_id`) and still teach in it.
 */
async function readGrantPerson(profileId: string): Promise<GrantPerson | null> {
  const client = service();
  const [{ data: account, error: accountError }, { data: profile, error: profileError }] =
    await Promise.all([
      client.auth.admin.getUserById(profileId),
      client
        .from("profiles")
        .select("role, display_name, org_id")
        .eq("id", profileId)
        .maybeSingle(),
    ]);
  if (accountError || profileError) {
    throw new Error(`reading the person: ${profileError?.code ?? accountError?.status ?? "auth"}`);
  }
  const email = account.user?.email;
  if (!email) return null;
  const orgId = profile?.org_id ?? null;
  let workspaceName: string | null = null;
  let founderId: string | null = null;
  if (orgId) {
    const { data: org, error: orgError } = await client
      .from("orgs")
      .select("name, founder_id")
      .eq("id", orgId)
      .maybeSingle();
    if (orgError) throw new Error(`reading the workspace: ${orgError.code ?? "unknown"}`);
    workspaceName = org?.name ?? null;
    founderId = org?.founder_id ?? null;
  }
  const teaches = profile?.role === "instructor" || profile?.role === "admin";
  return {
    profileId,
    email,
    displayName: profile?.display_name ?? null,
    orgId,
    workspaceName,
    isFounder: teaches && founderId === profileId,
  };
}

/**
 * Free access on the People page (#689): Give free access (beta or grandfathered), Give a
 * Program (a trial or a contract), Extend a Program, and Revoke. The form posts `action` and the
 * dialog's fields, with `profile_id` for the first three and `grant_id` for Revoke; whom it is
 * for is read by that id, never from the form. The founder is emailed after the change, which
 * stands whether or not the email goes.
 */
export async function freeAccessAction(
  _previous: FreeAccessState,
  formData: FormData,
): Promise<FreeAccessAnswer> {
  const owner = await requireRecentOwner();
  const parsed = parseFreeAccessForm(formData);
  if (!parsed.ok) {
    return {
      status: "error",
      action: parsed.action,
      message: parsed.message,
      ...(parsed.field ? { field: parsed.field } : {}),
    };
  }

  const requestHeaders = await headers();
  const answer = await runFreeAccessAction(owner.userId, parsed.value, {
    takeLimit: () => takeOwnerAdd(owner.userId),
    readPerson: readGrantPerson,
    store: () => createOwnerGrantStore(service()),
    sendEmail: (message, recipient) =>
      sendFreeAccessEmail(message, recipient, owner.userId, { requestHeaders }),
  });
  revalidatePath(OWNER_PEOPLE_PATH);
  return answer;
}
