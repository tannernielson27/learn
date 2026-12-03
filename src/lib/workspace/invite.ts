import type {
  CreatedInvite,
  FoundInvite,
  InviteRefusal as CreateInviteRefusal,
  RevokedInvite,
} from "@/lib/supabase/workspace";
import { parseInviteAddress } from "./inviteAddress";
import type { WorkspaceInvite, WorkspaceInviteEmailResult } from "./inviteEmail";
import type { WorkspaceAccess } from "@/lib/billing/access";
import { PLAN_NAMES } from "@/lib/billing/billingCopy";
import {
  WORKSPACE_DAILY_INVITES,
  WORKSPACE_PENDING_CAP,
  WORKSPACE_RECIPIENT_DAILY_INVITES,
} from "./workspace";

/**
 * A workspace invitation, from both ends.
 *
 * First, the page the invitation opens, `/w/<token>`: its path, what it says, and the rule for
 * when accepting ends whatever access the account had before.
 *
 * Then, what the inviting teacher does on `/author/workspace`: inviting a colleague, revoking an
 * invitation and sending one again, as that page's Server Functions run them. Everything that
 * touches the database or the mailer is handed in, so the order of the steps and the sentence each
 * ending gets are tested here without either. The raw token is held between `create` and `send`
 * and goes nowhere else: no outcome carries it and no log line does.
 *
 * The page's half is `invitePage.ts`, re-exported here: it imports no zod, so the page's own
 * client components and the proxy import it directly. This file's half checks an address with
 * zod (`inviteAddress.ts`) and is the server's alone.
 *
 * No React, Next or Supabase at run time: the only things taken from the Supabase layer are types.
 */

export * from "./invitePage";

// ---------------------------------------------------------------------------
// The inviting teacher's side, /author/workspace
// ---------------------------------------------------------------------------

/** What an action tells the teacher. A failure is a plain sentence, never the database's text. */
export type InviteOutcome = { ok: true; email: string } | { ok: false; message: string };

export type RevokeOutcome = { ok: true } | { ok: false; message: string };

/** The signed-in teacher, as the server verified them, and the workspace they are in. */
export interface Inviter {
  id: string;
  email: string;
  workspaceName: string;
}

export interface InviteDeps {
  /** `create_org_invite` as the service role, for the verified inviter. */
  create(inviterId: string, email: string): Promise<CreatedInvite>;
  /** `revoke_org_invite` as the signed-in teacher. */
  revoke(inviteId: string): Promise<RevokedInvite>;
  /** `sendWorkspaceInviteEmail`. The only place the token goes. */
  send(invite: WorkspaceInvite): Promise<WorkspaceInviteEmailResult>;
  /**
   * The workspace's plan and teacher cap (`workspace_access()`), read only when the workspace is
   * full, to say so in its own numbers. Without it, or without an answer, the plain sentence.
   */
  teacherLimit?(): Promise<TeacherLimit | null>;
}

/** What a full workspace's sentence is worded from (#661). */
export type TeacherLimit = Pick<WorkspaceAccess, "plan" | "teacherCap">;

export interface ResendDeps extends InviteDeps {
  /** The invitation, read from the teacher's own workspace by id. */
  find(inviteId: string): Promise<FoundInvite>;
  /** The inviter's invitations since a moment, as `create_org_invite` counts them. */
  recentCount(inviterId: string, since: Date): Promise<number | null>;
  /**
   * The invitations this workspace has made to one address since a moment. `create_org_invite`
   * counts every workspace's; the teacher's own client sees only their own.
   */
  recipientCount(email: string, since: Date): Promise<number | null>;
  now(): Date;
}

const ONE_DAY = 24 * 60 * 60 * 1000;

/** One sentence for each refusal of `create_org_invite`. */
export const INVITE_REFUSAL_MESSAGES: Record<CreateInviteRefusal, string> = {
  invalid_email: "Enter one email address for your colleague, like name@school.edu.",
  shared_workspace: "Inviting colleagues is not available in this workspace.",
  unconfirmed:
    "Confirm your own email address before you invite anyone. Open the link in the email LeaRN sent you, or ask for a new one from your library.",
  already_member: "That address already belongs to a teacher in this workspace.",
  already_invited:
    "That address already has a pending invitation. Resend or revoke it in the list below.",
  members_full: "This workspace has as many teachers as it can hold.",
  invites_full: `This workspace has ${WORKSPACE_PENDING_CAP} pending invitations, the most it can hold at once. Revoke one to send another.`,
  rate_limited: `You have sent ${WORKSPACE_DAILY_INVITES} invitations in the last 24 hours. Try again tomorrow.`,
  recipient_limited:
    "This address has been invited too many times in the last 24 hours. Try again tomorrow.",
};

/**
 * A full workspace, in its plan's numbers (#661): "This workspace has 5 teachers, the most the
 * Team plan allows." A workspace with no plan, a legacy one or a Program is told only its cap.
 */
export function membersFullMessage({ plan, teacherCap }: TeacherLimit): string {
  const teachers = `${teacherCap} ${teacherCap === 1 ? "teacher" : "teachers"}`;
  return plan === "individual" || plan === "team"
    ? `This workspace has ${teachers}, the most the ${PLAN_NAMES[plan]} allows.`
    : `This workspace has ${teachers}, the most it can hold.`;
}

export const INVITE_NOT_MADE = "The invitation could not be made just now. Try again in a moment.";

/** Why no email went out, and when trying again could work. */
const NOT_SENT: Record<
  Exclude<WorkspaceInviteEmailResult, "sent">,
  [why: string, retry: string]
> = {
  rate_limited: [
    `You have sent ${WORKSPACE_DAILY_INVITES} invitation emails today, so this one was not sent.`,
    "Try again tomorrow.",
  ],
  ceiling: [
    "LeaRN has sent as many invitation emails as it sends in an hour, so this one was not sent.",
    "Try again in an hour.",
  ],
  failed: ["The invitation email could not be sent.", "Try again in a moment."],
};

const NOTHING_PENDING = "No invitation is pending for that address.";
const LEFT_PENDING =
  "An invitation is still listed below with no email behind it. Revoke it before you try again.";

/** What the teacher reads when the email did not go out, by whether the invitation was undone. */
export function notSentMessage(
  result: Exclude<WorkspaceInviteEmailResult, "sent">,
  withdrawn: boolean,
): string {
  const [why, retry] = NOT_SENT[result] ?? NOT_SENT.failed;
  return `${why} ${withdrawn ? NOTHING_PENDING : LEFT_PENDING} ${retry}`;
}

export const INVITE_GONE = "That invitation is no longer pending. Reload the page to see the list.";
export const INVITE_ACCEPTED =
  "Your colleague has already accepted that invitation. Reload the page to see them in Teachers.";
export const REVOKE_FAILED = "Could not revoke the invitation. Try again.";
export const RESEND_FAILED = "Could not resend the invitation. Nothing was changed. Try again.";
export const RESEND_AT_LIMIT = `You have sent ${WORKSPACE_DAILY_INVITES} invitations in the last 24 hours, so this one was not resent. The earlier invitation is unchanged.`;
export const RESEND_RECIPIENT_LIMIT =
  "This address has been invited too many times in the last 24 hours, so this invitation was not resent. The earlier invitation is unchanged.";
export const RESEND_BAD_ADDRESS =
  "That address cannot be emailed. Revoke the invitation and invite your colleague again.";
export const EARLIER_REVOKED = "The earlier invitation was revoked, and a new one was not sent.";

/**
 * A dependency that throws is a failure like any other. Only the error's name is logged: its
 * message could carry an address or the token.
 */
async function attempt<T>(step: string, run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    console.error(`[workspace] ${step} threw`, {
      name: error instanceof Error ? error.name : "unknown",
    });
    return fallback;
  }
}

/**
 * Makes an invitation and emails it. If the email does not go out, the invitation just made is
 * revoked, so no address is left holding an invitation nobody was told about; if even that fails,
 * the sentence says the invitation is still listed.
 *
 * `email` has already passed `parseInviteAddress`.
 */
export async function sendInvitation(
  inviter: Inviter,
  email: string,
  deps: InviteDeps,
): Promise<InviteOutcome> {
  const created = await attempt<CreatedInvite>(
    "making an invitation",
    () => deps.create(inviter.id, email),
    { status: "failed" },
  );
  if (created.status === "failed") return { ok: false, message: INVITE_NOT_MADE };
  if (created.status === "members_full" && deps.teacherLimit) {
    const read = deps.teacherLimit;
    const limit = await attempt("reading the teacher cap", () => read(), null);
    return {
      ok: false,
      message: limit ? membersFullMessage(limit) : INVITE_REFUSAL_MESSAGES.members_full,
    };
  }
  if (created.status !== "created") {
    return { ok: false, message: INVITE_REFUSAL_MESSAGES[created.status] };
  }

  const sent = await attempt<WorkspaceInviteEmailResult>(
    "sending an invitation",
    () =>
      deps.send({
        inviteId: created.inviteId,
        token: created.token,
        to: email,
        inviterId: inviter.id,
        inviterEmail: inviter.email,
        workspaceName: inviter.workspaceName,
      }),
    "failed",
  );
  if (sent === "sent") return { ok: true, email };

  const revoked = await attempt<RevokedInvite>(
    "withdrawing an unsent invitation",
    () => deps.revoke(created.inviteId),
    "failed",
  );
  return { ok: false, message: notSentMessage(sent, revoked === "revoked") };
}

/** Revokes one invitation. An id that is not one of the workspace's is simply not found. */
export async function revokeInvitation(
  inviteId: string,
  deps: Pick<InviteDeps, "revoke">,
): Promise<RevokeOutcome> {
  const revoked = await attempt<RevokedInvite>(
    "revoking an invitation",
    () => deps.revoke(inviteId),
    "failed",
  );
  if (revoked === "revoked") return { ok: true };
  if (revoked === "already_accepted") return { ok: false, message: INVITE_ACCEPTED };
  if (revoked === "not_found") return { ok: false, message: INVITE_GONE };
  return { ok: false, message: REVOKE_FAILED };
}

/**
 * Sends an invitation again. The database keeps only the token's hash, so the first link cannot
 * be mailed twice: the earlier invitation is revoked and a new one made for the same address,
 * which counts toward the inviter's five a day like any other.
 *
 * The counts are read first. A teacher already at five, or an address already at its three, would
 * otherwise lose the invitation they have and get nothing in its place; `create_org_invite` still
 * has the last word.
 */
export async function resendInvitation(
  inviter: Inviter,
  inviteId: string,
  deps: ResendDeps,
): Promise<InviteOutcome> {
  const found = await attempt<FoundInvite>(
    "reading an invitation",
    () => deps.find(inviteId),
    "failed",
  );
  if (found === "failed") return { ok: false, message: RESEND_FAILED };
  if (found === "gone") return { ok: false, message: INVITE_GONE };
  if (found === "accepted") return { ok: false, message: INVITE_ACCEPTED };

  // The stored address is checked like a typed one before it is printed in another email.
  const address = parseInviteAddress(found.email);
  if (!address.ok) return { ok: false, message: RESEND_BAD_ADDRESS };

  const since = new Date(deps.now().getTime() - ONE_DAY);
  const recent = await attempt<number | null>(
    "counting invitations",
    () => deps.recentCount(inviter.id, since),
    null,
  );
  if (recent === null) return { ok: false, message: RESEND_FAILED };
  if (recent >= WORKSPACE_DAILY_INVITES) return { ok: false, message: RESEND_AT_LIMIT };

  // The same for the address's three a day. Only this workspace's invitations can be counted
  // here; if other workspaces filled the three, `create_org_invite` refuses after the revoke.
  const received = await attempt<number | null>(
    "counting an address's invitations",
    () => deps.recipientCount(address.email, since),
    null,
  );
  if (received === null) return { ok: false, message: RESEND_FAILED };
  if (received >= WORKSPACE_RECIPIENT_DAILY_INVITES) {
    return { ok: false, message: RESEND_RECIPIENT_LIMIT };
  }

  const revoked = await attempt<RevokedInvite>(
    "revoking an invitation",
    () => deps.revoke(inviteId),
    "failed",
  );
  if (revoked === "already_accepted") return { ok: false, message: INVITE_ACCEPTED };
  if (revoked === "not_found") return { ok: false, message: INVITE_GONE };
  if (revoked !== "revoked") return { ok: false, message: RESEND_FAILED };

  const outcome = await sendInvitation(inviter, address.email, deps);
  if (outcome.ok) return outcome;
  return { ok: false, message: `${EARLIER_REVOKED} ${outcome.message}` };
}
