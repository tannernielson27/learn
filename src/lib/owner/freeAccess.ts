import { formatBillingLastDay } from "@/lib/billing/billingCopy";
import { sendLoggedEmail, type LoggedEmailSender } from "@/lib/email/send";
import {
  renderFreeAccessEmail,
  type FreeAccessEvent,
  type FreeAccessKindWords,
} from "@/lib/email/templates/freeAccess";
import {
  canonicalSiteOrigin,
  type DeploymentEnv,
  type RequestHeaders,
} from "@/lib/http/siteOrigin";
import type {
  ExtendProgramOutcome,
  GiveAccessOutcome,
  GiveProgramOutcome,
  OwnerGrantStore,
  RevokeAccessOutcome,
} from "@/lib/supabase/ownerGrants";
import { WORKSPACE_PATH } from "@/lib/workspace/workspace";
import { OWNER_LIMIT_MESSAGES, type OwnerAllowance } from "./addLimit";
import {
  BAND_CAPS,
  FREE_ACCESS_FIELD_MESSAGES,
  type FreeAccessActionKind,
  type FreeAccessAnswer,
  type FreeAccessInput,
} from "./freeAccessState";

/**
 * Free access on the People page (#689, ADR 0021 §7), after the gate: the Server Function has
 * already checked a platform owner who signed in within 15 minutes and parsed the dialog. Here:
 * the owner's rate limit, the founder read by id (never from the form), the database call (which
 * checks the owner again and writes the audit row in the same transaction), then the founder's
 * email.
 *
 * The grant comes first and stands on its own: an email that does not send is said in the answer,
 * never undone. Giving and extending always email; revoking emails only when the owner ticked
 * Tell them (ADR 0021 §7).
 *
 * Every answer is a plain sentence. Nothing here throws: a failure is logged without an address
 * and answered "Nothing was done".
 */

/** The person on the row, read by id with the service role. */
export interface GrantPerson {
  profileId: string;
  email: string;
  displayName: string | null;
  /** Their workspace, if they have one. */
  orgId: string | null;
  workspaceName: string | null;
  /** They started that workspace and teach in it. */
  isFounder: boolean;
}

/** What the founder's email says happened. */
export interface FreeAccessMessage {
  event: FreeAccessEvent;
  access: FreeAccessKindWords;
  expiresAt: string | null;
  teacherCap: number | null;
}

export type FreeAccessEmailResult = "sent" | "suppressed" | "failed";

export interface FreeAccessDeps {
  takeLimit(): Promise<OwnerAllowance>;
  readPerson(profileId: string): Promise<GrantPerson | null>;
  store(): OwnerGrantStore;
  sendEmail(
    message: FreeAccessMessage,
    recipient: { profileId: string; email: string },
  ): Promise<FreeAccessEmailResult>;
}

export const FREE_ACCESS_MESSAGES = {
  failed: "Nothing was done. Try again in a minute.",
  notOwner: "Only a platform owner can do that.",
  notFound: FREE_ACCESS_FIELD_MESSAGES.notFound,
} as const;

function log(step: string, error: unknown): void {
  // The store's errors name the function and the Postgres code; never a row or an address.
  console.error(`[owner] ${step} failed`, {
    error: error instanceof Error ? error.message.slice(0, 120) : "unknown",
  });
}

function done(action: FreeAccessActionKind, message: string): FreeAccessAnswer {
  return { status: "done", action, message };
}

function refused(
  action: FreeAccessActionKind,
  message: string,
  field?: "reason" | "ends_on" | "band" | "contract_ref",
): FreeAccessAnswer {
  return { status: "error", action, message, ...(field ? { field } : {}) };
}

function through(expiresAt: string | null): string {
  const day = formatBillingLastDay(expiresAt);
  return day ? ` through ${day}` : " with no end date";
}

/** What the answer says about the email, after the grant. */
export function emailSentence(result: FreeAccessEmailResult, email: string): string {
  if (result === "sent") return `An email is on its way to ${email}.`;
  if (result === "suppressed") {
    return `No email was sent: ${email} is on the do-not-send list.`;
  }
  return `The email to ${email} did not send; the change stands.`;
}

export function giveAccessAnswer(outcome: GiveAccessOutcome, workspace: string) {
  switch (outcome) {
    case "bad_kind":
      return { ok: false, message: "Only beta or grandfathered free access is given here." };
    case "bad_reason":
      return { ok: false, message: FREE_ACCESS_FIELD_MESSAGES.reason, field: "reason" as const };
    case "bad_dates":
      return {
        ok: false,
        message: "That last day has already passed. Nothing was given.",
        field: "ends_on" as const,
      };
    case "has_access":
      return {
        ok: false,
        message: `${workspace} already has free access or a Program. Revoke it first. Nothing was given.`,
      };
    case "paid_plan":
      return { ok: false, message: `${workspace} has a subscription. Nothing was given.` };
    case "not_found":
      return { ok: false, message: FREE_ACCESS_MESSAGES.notFound };
    case "not_owner":
      return { ok: false, message: FREE_ACCESS_MESSAGES.notOwner };
    default:
      return { ok: false, message: FREE_ACCESS_MESSAGES.failed };
  }
}

export function programAnswer(
  outcome: GiveProgramOutcome | ExtendProgramOutcome,
  workspace: string,
) {
  switch (outcome) {
    case "unknown_founder":
      return {
        ok: false,
        message: `The person who started ${workspace} does not teach in it now, so nothing was changed.`,
      };
    case "bad_band":
      return { ok: false, message: FREE_ACCESS_FIELD_MESSAGES.band, field: "band" as const };
    case "bad_dates":
      return {
        ok: false,
        message:
          "The dates were refused: the last day must be after the first, and not already past.",
        field: "ends_on" as const,
      };
    case "bad_ref":
      return {
        ok: false,
        message: FREE_ACCESS_FIELD_MESSAGES.contractRef,
        field: "contract_ref" as const,
      };
    case "has_program":
      return {
        ok: false,
        message: `${workspace} already has a Program. Extend it, or revoke it first.`,
      };
    case "trial_used":
      return {
        ok: false,
        message: `${workspace} has had its Program trial. There is one per workspace.`,
      };
    case "no_program":
      return { ok: false, message: `${workspace} has no Program to extend.` };
    case "paid_plan":
      return {
        ok: false,
        message: `${workspace} has a subscription, so nothing was given. To replace it with a Program, use scripts/program.mjs with --replace-subscription.`,
      };
    case "invalid":
      return {
        ok: false,
        message: FREE_ACCESS_FIELD_MESSAGES.reasonTooLong,
        field: "reason" as const,
      };
    case "not_owner":
      return { ok: false, message: FREE_ACCESS_MESSAGES.notOwner };
    default:
      return { ok: false, message: FREE_ACCESS_MESSAGES.failed };
  }
}

export function revokeAnswer(outcome: RevokeAccessOutcome) {
  switch (outcome) {
    case "already_ended":
      return { ok: true, message: "That free access had already ended. Nothing changed." };
    case "not_free":
      return { ok: false, message: "A semester pass was paid for, so it is not revoked here." };
    case "shared":
      return { ok: false, message: "The shared workspace's free access is never revoked here." };
    case "bad_reason":
      return {
        ok: false,
        message: FREE_ACCESS_FIELD_MESSAGES.reasonTooLong,
        field: "reason" as const,
      };
    case "not_owner":
      return { ok: false, message: FREE_ACCESS_MESSAGES.notOwner };
    default:
      return { ok: false, message: FREE_ACCESS_MESSAGES.notFound };
  }
}

type Answered = {
  ok: boolean;
  message: string;
  field?: "reason" | "ends_on" | "band" | "contract_ref";
};

function fromResult(action: FreeAccessActionKind, result: Answered): FreeAccessAnswer {
  return result.ok ? done(action, result.message) : refused(action, result.message, result.field);
}

function capOf(input: Extract<FreeAccessInput, { action: "give_program" }>): number {
  return input.band === "XL" ? (input.teacherCap ?? 0) : BAND_CAPS[input.band];
}

function wordsFor(kind: string | null): FreeAccessKindWords {
  return kind === "program" || kind === "program_trial" ? kind : "free_access";
}

/** Runs one confirmed dialog for `ownerId`. */
export async function runFreeAccessAction(
  ownerId: string,
  input: FreeAccessInput,
  deps: FreeAccessDeps,
): Promise<FreeAccessAnswer> {
  const { action } = input;
  const allowance = await deps.takeLimit();
  if (allowance !== "ok") return refused(action, OWNER_LIMIT_MESSAGES[allowance]);

  try {
    if (input.action === "revoke") return await revoke(ownerId, input, deps);

    const person = await deps.readPerson(input.profileId);
    if (!person) return refused(action, FREE_ACCESS_MESSAGES.notFound);
    const workspace = person.workspaceName?.trim() || "Their workspace";
    if (!person.isFounder || !person.orgId) {
      return refused(
        action,
        `${person.displayName?.trim() || person.email} did not start the workspace they teach in. Free access is given on the row of the person who did.`,
      );
    }
    const recipient = { profileId: person.profileId, email: person.email };

    if (input.action === "give_access") {
      const given = await deps.store().giveAccess({
        owner: ownerId,
        orgId: person.orgId,
        kind: input.kind,
        reason: input.reason,
        endsOn: input.endsOn,
      });
      if (given.outcome !== "granted") {
        return fromResult(action, giveAccessAnswer(given.outcome, workspace));
      }
      const label = input.kind === "beta" ? "beta access" : "free access (grandfathered)";
      const sent = await deps.sendEmail(
        { event: "granted", access: "free_access", expiresAt: given.expiresAt, teacherCap: null },
        recipient,
      );
      return done(
        action,
        `${workspace} has ${label}${through(given.expiresAt)}. ${emailSentence(sent, person.email)}`,
      );
    }

    if (input.action === "give_program") {
      const given = await deps.store().giveProgram({
        owner: ownerId,
        founderEmail: person.email,
        kind: input.kind,
        band: input.band,
        teacherCap: input.teacherCap,
        startsOn: input.startsOn,
        endsOn: input.endsOn,
        contractRef: input.contractRef,
        reason: input.reason,
      });
      if (given.outcome !== "granted") {
        return fromResult(action, programAnswer(given.outcome, workspace));
      }
      const cap = capOf(input);
      const sent = await deps.sendEmail(
        { event: "granted", access: input.kind, expiresAt: given.expiresAt, teacherCap: cap },
        recipient,
      );
      const name = input.kind === "program" ? "a Program" : "a Program trial";
      return done(
        action,
        `${workspace} has ${name}${through(given.expiresAt)}, up to ${cap} teachers. ${emailSentence(sent, person.email)}`,
      );
    }

    const extended = await deps.store().extendProgram({
      owner: ownerId,
      founderEmail: person.email,
      endsOn: input.endsOn,
    });
    if (extended.outcome !== "extended") {
      return fromResult(action, programAnswer(extended.outcome, workspace));
    }
    const sent = await deps.sendEmail(
      { event: "extended", access: "program", expiresAt: extended.expiresAt, teacherCap: null },
      recipient,
    );
    return done(
      action,
      `${workspace}'s Program now runs${through(extended.expiresAt)}. ${emailSentence(sent, person.email)}`,
    );
  } catch (caught) {
    log(`the ${action} free access action`, caught);
    return refused(action, FREE_ACCESS_MESSAGES.failed);
  }
}

async function revoke(
  ownerId: string,
  input: Extract<FreeAccessInput, { action: "revoke" }>,
  deps: FreeAccessDeps,
): Promise<FreeAccessAnswer> {
  const revoked = await deps.store().revokeAccess({
    owner: ownerId,
    grantId: input.grantId,
    reason: input.reason,
  });
  if (revoked.outcome !== "revoked" && revoked.outcome !== "program") {
    return fromResult("revoke", revokeAnswer(revoked.outcome));
  }

  const founder = revoked.founderProfileId ? await deps.readPerson(revoked.founderProfileId) : null;
  const sameWorkspace = founder !== null && founder.orgId === revoked.orgId;
  const workspace = (sameWorkspace && founder.workspaceName?.trim()) || "That workspace";

  let what: string;
  if (revoked.outcome === "program") {
    // #664's revoke_program names the workspace by its founder's address.
    if (!founder || !sameWorkspace || !founder.isFounder) {
      return refused(
        "revoke",
        "The person who started that workspace does not teach in it now, so its Program cannot be revoked here. Use scripts/program.mjs.",
      );
    }
    const program = await deps.store().revokeProgram({
      owner: ownerId,
      founderEmail: founder.email,
      reason: input.reason,
    });
    if (program.outcome !== "revoked") {
      return fromResult(
        "revoke",
        programAnswer(program.outcome === "bad_reason" ? "invalid" : program.outcome, workspace),
      );
    }
    if (program.grantsRevoked === 0) {
      return done("revoke", `${workspace} had no open Program. Nothing changed.`);
    }
    what = `${workspace}'s Program is revoked.`;
  } else {
    what = `${workspace}'s free access is revoked.`;
  }

  if (!input.tellThem) return done("revoke", `${what} No email was sent.`);
  if (!founder)
    return done("revoke", `${what} Nobody started that workspace, so no email was sent.`);
  const sent = await deps.sendEmail(
    { event: "revoked", access: wordsFor(revoked.kind), expiresAt: null, teacherCap: null },
    { profileId: founder.profileId, email: founder.email },
  );
  return done("revoke", `${what} ${emailSentence(sent, founder.email)}`);
}

/**
 * The email's link: sign-in, going on to the workspace page, where Billing says what the
 * workspace has. A signed-in visitor goes straight on; anyone else signs in first.
 */
export function workspaceLink(origin: string): string {
  return new URL(`/sign-in?next=${encodeURIComponent(WORKSPACE_PATH)}`, origin).toString();
}

/** What `sendFreeAccessEmail` needs, injected so it can be tested. */
export interface FreeAccessEmailDeps {
  /** The owner's request; only its origin is used, and only off production. */
  requestHeaders: RequestHeaders;
  /** For tests; defaults to the deployment's own variables. */
  env?: DeploymentEnv;
  /** `sendLoggedEmail` (the default). Injected in tests. */
  send?: LoggedEmailSender;
  /** For tests; defaults to a random UUID. */
  nonce?: () => string;
}

/**
 * Emails the founder what changed, as kind `access_granted` (given or extended) or
 * `access_revoked`, through `sendLoggedEmail`, with the owner as `causedBy`, so it is in the email
 * log and an address on the do-not-send list gets nothing. The link is the workspace page, through
 * sign-in, on the canonical origin. Never throws.
 */
export async function sendFreeAccessEmail(
  message: FreeAccessMessage,
  recipient: { profileId: string; email: string },
  ownerId: string,
  deps: FreeAccessEmailDeps,
): Promise<FreeAccessEmailResult> {
  try {
    const origin = canonicalSiteOrigin(deps.requestHeaders, deps.env);
    const email = renderFreeAccessEmail({
      event: message.event,
      access: message.access,
      lastDay: formatBillingLastDay(message.expiresAt),
      teacherCap: message.teacherCap,
      link: workspaceLink(origin),
    });
    const kind = message.event === "revoked" ? "access_revoked" : "access_granted";
    const nonce = deps.nonce?.() ?? crypto.randomUUID();
    const result = await (deps.send ?? sendLoggedEmail)({
      kind,
      to: recipient.email,
      profileId: recipient.profileId,
      causedBy: ownerId,
      ...email,
      // From what it is about, never the address. Fresh each time.
      idempotencyKey: `owner_${kind}:${recipient.profileId}:${nonce}`,
    });
    if (result.status === "sent" || result.status === "suppressed") return result.status;
    // Billing mail always sends (EMAIL_KIND_POLICY), so it is never opted out of; if it were,
    // nothing went, as with a suppressed address.
    if (result.status === "skipped") return "suppressed";
    console.error("[owner] sending the free access email failed", { kind: result.errorKind });
    return "failed";
  } catch (error) {
    console.error("[owner] sending the free access email failed", {
      name: error instanceof Error ? error.name : "unknown",
    });
    return "failed";
  }
}
