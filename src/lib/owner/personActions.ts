import type {
  ClearSuppressionOutcome,
  OwnerActionStore,
  RemoveFromSharedOutcome,
  SetRoleOutcome,
} from "@/lib/supabase/ownerActions";
import type { AccountLinkKind, AccountLinkPerson, AccountLinkResult } from "./accountLinkEmail";
import { OWNER_LIMIT_MESSAGES, type OwnerAllowance } from "./addLimit";
import type { PersonActionAnswer, PersonActionKind } from "./personActionState";

/**
 * The per-person actions on the People page (#688, ADR 0021 §1), after the gate: the Server
 * Function has already checked a platform owner who signed in within 15 minutes. Here: the
 * owner's rate limit, the person read by id (never from the form), the action, and its audit row.
 *
 * The database actions (role, removal, do-not-send) write their own audit row in the same
 * transaction. The emails change nothing in the database, so their row is written here, first:
 * if it cannot be written, nothing is sent.
 *
 * Every answer is a plain sentence. Nothing here throws: a failure is logged without an address
 * and answered "Nothing was done".
 */

/** The person, read by id with the service role. */
export interface ActionPerson {
  profileId: string;
  email: string;
  displayName: string | null;
  role: AccountLinkPerson["role"];
}

export interface PersonActionDeps {
  takeLimit(): Promise<OwnerAllowance>;
  readPerson(profileId: string): Promise<ActionPerson | null>;
  store(): OwnerActionStore;
  sendLink(kind: AccountLinkKind, person: AccountLinkPerson): Promise<AccountLinkResult>;
}

export const PERSON_ACTION_MESSAGES = {
  notFound: "That person could not be found. Reload the page.",
  failed: "Nothing was done. Try again in a minute.",
  notOwner: "Only a platform owner can do that.",
} as const;

function nameOf(person: ActionPerson): string {
  return person.displayName?.trim() || person.email;
}

function log(step: string, error: unknown): void {
  // The store's errors name the function and the Postgres code; never a row or an address.
  console.error(`[owner] ${step} failed`, {
    error: error instanceof Error ? error.message.slice(0, 120) : "unknown",
  });
}

const LINK_WORDS: Record<AccountLinkKind, string> = {
  sign_in: "A sign-in link",
  reset: "A password reset",
};

export function linkAnswer(kind: AccountLinkKind, result: AccountLinkResult, email: string) {
  if (result === "sent")
    return { ok: true, message: `${LINK_WORDS[kind]} is on its way to ${email}.` };
  if (result === "suppressed") {
    return {
      ok: false,
      message: `Nothing was sent: ${email} is on the do-not-send list. Clear it first if the address has been fixed.`,
    };
  }
  return { ok: false, message: "The email did not send. Try again in a few minutes." };
}

export function roleAnswer(outcome: SetRoleOutcome, name: string, role: "instructor" | "admin") {
  const word = role === "admin" ? "an admin" : "a teacher";
  switch (outcome) {
    case "changed":
      return { ok: true, message: `${name} is now ${word}.` };
    case "unchanged":
      return { ok: true, message: `${name} is already ${word}. Nothing changed.` };
    case "last_admin":
      return {
        ok: false,
        message: `${name} is the only admin of their workspace, so they stay an admin. Make someone else an admin first.`,
      };
    case "student":
      return { ok: false, message: `${name} is a student. A student's role is not changed here.` };
    case "not_found":
      return { ok: false, message: `${name} does not teach in a workspace. Nothing changed.` };
    case "not_owner":
      return { ok: false, message: PERSON_ACTION_MESSAGES.notOwner };
    default:
      return { ok: false, message: PERSON_ACTION_MESSAGES.failed };
  }
}

export function removeAnswer(outcome: RemoveFromSharedOutcome, name: string) {
  switch (outcome) {
    case "removed":
      return {
        ok: true,
        message: `${name} is out of the shared workspace. They have an empty workspace of their own now, and were signed out everywhere.`,
      };
    case "not_shared":
      return {
        ok: false,
        message: `${name} does not teach in the shared workspace. Nothing changed.`,
      };
    case "is_admin":
      return {
        ok: false,
        message: `${name} is an admin of the shared workspace. Make them a teacher first, then remove them.`,
      };
    case "student":
      return { ok: false, message: `${name} is a student. Nothing changed.` };
    case "not_owner":
      return { ok: false, message: PERSON_ACTION_MESSAGES.notOwner };
    default:
      return { ok: false, message: `${name} does not teach in a workspace. Nothing changed.` };
  }
}

export function clearAnswer(outcome: ClearSuppressionOutcome, email: string) {
  switch (outcome) {
    case "cleared":
      return {
        ok: true,
        message: `${email} is off the do-not-send list. LeaRN emails it again.`,
      };
    case "not_suppressed":
      return { ok: true, message: `${email} was not on the do-not-send list. Nothing changed.` };
    case "not_owner":
      return { ok: false, message: PERSON_ACTION_MESSAGES.notOwner };
    default:
      return { ok: false, message: "That address cannot be cleared. Nothing changed." };
  }
}

function answer(action: PersonActionKind, result: { ok: boolean; message: string }) {
  return { status: result.ok ? "done" : "error", action, message: result.message } as const;
}

function error(action: PersonActionKind, message: string): PersonActionAnswer {
  return { status: "error", action, message };
}

const LINK_KIND: Partial<Record<PersonActionKind, AccountLinkKind>> = {
  sign_in_link: "sign_in",
  password_reset: "reset",
};

const LINK_AUDIT = {
  sign_in: "owner_send_sign_in_link",
  reset: "owner_send_password_reset",
} as const;

/**
 * Runs one action for `ownerId` on `profileId`. `resend_invite` is not here: the Server Function
 * hands it to #687's Send again, which has its own limit.
 */
export async function runPersonAction(
  ownerId: string,
  action: Exclude<PersonActionKind, "resend_invite">,
  profileId: string,
  deps: PersonActionDeps,
): Promise<PersonActionAnswer> {
  const allowance = await deps.takeLimit();
  if (allowance !== "ok") return error(action, OWNER_LIMIT_MESSAGES[allowance]);

  let person: ActionPerson | null;
  try {
    person = await deps.readPerson(profileId);
  } catch (caught) {
    log("reading the person", caught);
    return error(action, PERSON_ACTION_MESSAGES.failed);
  }
  if (!person) return error(action, PERSON_ACTION_MESSAGES.notFound);
  const name = nameOf(person);

  try {
    const linkKind = LINK_KIND[action];
    if (linkKind) {
      // First, so an email that is not on the record is never sent.
      await deps.store().recordAudit({
        owner: ownerId,
        action: LINK_AUDIT[linkKind],
        subject: person.profileId,
      });
      const result = await deps.sendLink(linkKind, person);
      return answer(action, linkAnswer(linkKind, result, person.email));
    }

    switch (action) {
      case "make_admin":
      case "make_teacher": {
        const role = action === "make_admin" ? "admin" : "instructor";
        const outcome = await deps.store().setRole(ownerId, person.profileId, role);
        return answer(action, roleAnswer(outcome, name, role));
      }
      case "remove_from_shared": {
        const outcome = await deps.store().removeFromShared(ownerId, person.profileId);
        return answer(action, removeAnswer(outcome, name));
      }
      case "clear_do_not_send": {
        const outcome = await deps.store().clearSuppression(ownerId, person.email);
        return answer(action, clearAnswer(outcome, person.email));
      }
      default:
        return error(action, PERSON_ACTION_MESSAGES.failed);
    }
  } catch (caught) {
    log(`the ${action} action`, caught);
    return error(action, PERSON_ACTION_MESSAGES.failed);
  }
}
