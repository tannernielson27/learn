import { EMAIL_UNCONFIRMED_KEY } from "@/lib/auth/emailConfirmation";
import type { AddPersonOutcome, OwnerStore } from "@/lib/supabase/owner";
import type { AddPersonInput } from "./addPersonForm";
import type { AddPersonState } from "./addPersonState";
import type { OwnerInvitee } from "./inviteEmail";

interface AuthFailure {
  code?: string;
  status?: number;
}

/** What `addPerson` needs, injected so it can be tested. */
export interface AddPersonDeps {
  /** The service role's `auth.admin.createUser`. */
  createUser(params: {
    email: string;
    email_confirm: true;
    app_metadata: { [EMAIL_UNCONFIRMED_KEY]: true };
  }): Promise<{ data?: { user: { id: string } | null } | null; error: AuthFailure | null }>;
  /** The service role's `auth.admin.deleteUser`, for an account this call made and could not use. */
  deleteUser(userId: string): Promise<{ error: unknown }>;
  addPerson: OwnerStore["addPerson"];
  /** `sendOwnerInviteEmail`, bound to the request. Never throws. */
  sendInvite(person: OwnerInvitee): Promise<boolean>;
}

/** The sentence for each answer that is not `added`. */
export const ADD_PERSON_REFUSALS: Record<Exclude<AddPersonOutcome, "added">, string> & {
  failed: string;
} = {
  already_added: "That address already teaches in the shared LeaRN workspace. Nothing changed.",
  already_teaches:
    "That address already teaches in another workspace, so it was not moved or given a second one. Nothing changed.",
  student:
    "That address belongs to a student, and a student is not made a teacher here. Nothing changed.",
  no_account: "That account could not be found. Try again.",
  not_owner: "Only a platform owner can add a person.",
  invalid: "Check the form and try again.",
  failed: "The person could not be added. Nothing changed. Try again.",
};

/** GoTrue's answer to creating an address that already has an account. */
const EMAIL_EXISTS = "email_exists";

function log(step: string, error: unknown): void {
  // Never the address or the name.
  const { code, status } = (error ?? {}) as AuthFailure;
  console.error(`[owner] ${step} failed`, {
    status,
    code,
    error: error instanceof Error ? error.name : undefined,
  });
}

/** Takes back an account this call made, so a refusal leaves nothing behind. Never throws. */
async function undo(userId: string | null, deps: AddPersonDeps): Promise<void> {
  if (!userId) return;
  try {
    const removed = await deps.deleteUser(userId);
    if (removed.error) log("removing an account the add could not use", removed.error);
  } catch (error) {
    log("removing an account the add could not use", error);
  }
}

/**
 * Add a person (#687, ADR 0021 §1), for a platform owner the caller has already checked, with a
 * recent sign-in, under the owner's rate limit.
 *
 * 1. Makes the account with the admin API: confirmed as far as Auth is concerned, no password,
 *    and marked `learn_email_unconfirmed`, so opening the invitation confirms it and sends the
 *    person to choose a password. If the address already has an account, that account is used,
 *    and `owner_add_person` decides whether it may be: only one with no role and no workspace.
 * 2. `owner_add_person` puts it where the owner chose, or answers why not. An account made in
 *    step 1 that the database then refuses is deleted again.
 * 3. Emails the invitation. If that fails the account stays where it was put, and the answer
 *    says so (`emailSent: false`) so the page can offer Send again.
 *
 * Never throws.
 */
export async function addPerson(
  ownerId: string,
  input: AddPersonInput,
  deps: AddPersonDeps,
): Promise<AddPersonState> {
  let createdId: string | null = null;
  try {
    const created = await deps.createUser({
      email: input.email,
      email_confirm: true,
      app_metadata: { [EMAIL_UNCONFIRMED_KEY]: true },
    });
    if (created.error) {
      if (created.error.code !== EMAIL_EXISTS) {
        log("creating the account", created.error);
        return { status: "error", message: ADD_PERSON_REFUSALS.failed };
      }
    } else {
      createdId = created.data?.user?.id ?? null;
    }
  } catch (error) {
    log("creating the account", error);
    return { status: "error", message: ADD_PERSON_REFUSALS.failed };
  }

  let answer: Awaited<ReturnType<AddPersonDeps["addPerson"]>>;
  try {
    answer = await deps.addPerson({
      owner: ownerId,
      email: input.email,
      name: input.name,
      destination: input.destination,
      reason: input.reason,
    });
  } catch (error) {
    log("adding the person", error);
    await undo(createdId, deps);
    return { status: "error", message: ADD_PERSON_REFUSALS.failed };
  }

  if (answer.outcome !== "added" || !answer.profileId) {
    await undo(createdId, deps);
    const outcome = answer.outcome === "added" ? "failed" : answer.outcome;
    return { status: "error", message: ADD_PERSON_REFUSALS[outcome] };
  }

  const emailSent = await deps.sendInvite({
    profileId: answer.profileId,
    email: input.email,
    destination: input.destination,
  });
  return {
    status: "added",
    profileId: answer.profileId,
    email: input.email,
    destination: input.destination,
    emailSent,
  };
}
