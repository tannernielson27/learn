/**
 * Every app email goes through here (#684): `sendLoggedEmail` writes a row in the email log,
 * refuses an address on the do-not-send list, sends through the app mailer and records what
 * happened. Server-only, like the rest of src/lib/email.
 *
 *     const result = await sendLoggedEmail({
 *       kind: "welcome",
 *       to: user.email,
 *       profileId: user.id,
 *       subject, html, text,
 *       idempotencyKey: `welcome:${user.id}:${nonce}`, // optional
 *     });
 *     if (result.status === "sent") ...
 *
 * What it promises:
 *
 * - It never throws. Every outcome is a `SendLoggedEmailResult`.
 * - A row is written before anything is sent (`log_email_send`, migration
 *   20261207000100_email_log). If the address is on the do-not-send list the row is `suppressed`
 *   and nothing is sent. If the row cannot be written, nothing is sent either (`log_unavailable`):
 *   without the log there is no way to know the address is not suppressed.
 * - After the send the row becomes `sent` with Resend's id, or `failed` with the EmailError kind
 *   (`record_email_send`). The Resend webhook (#685) moves it on from there by that id.
 * - If the email went but recording it did not, the answer is still `sent`: the row stays
 *   `queued`, and that is logged.
 * - No address, subject or body reaches the console: log lines carry a step, an error kind and a
 *   database code at most.
 *
 * The idempotency key is the caller's when there is a retry to deduplicate (a reminder, an
 * invitation); otherwise it is `<kind>:<log row id>`, fresh for every send.
 */
import { createEmailLogStore } from "@/lib/supabase/emailLog";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { getMailer } from "./index";
import { EmailError, type EmailErrorKind, type Mailer } from "./types";

/** What the email is. The same list as `private.email_kind`. */
export const EMAIL_KINDS = [
  "sign_in",
  "sign_in_code",
  "reset",
  "class_invite",
  "welcome",
  "workspace_invite",
  "reminder",
  "access_granted",
  "access_revoked",
  "owner_invite",
  "digest",
  // #708: Delete your account. Asked, 2 days before, and done.
  "account_deletion_requested",
  "account_deletion_reminder",
  "account_deleted",
] as const;

export type EmailKind = (typeof EMAIL_KINDS)[number];

/**
 * Kinds no email setting may ever turn off (#708): the notices about an account's own deletion.
 * A future "emails you get" preference must leave these out of anything a person can switch off.
 * The do-not-send list still applies: an address that bounced or complained is not mailed again.
 */
export const REQUIRED_EMAIL_KINDS: ReadonlySet<EmailKind> = new Set<EmailKind>([
  "account_deletion_requested",
  "account_deletion_reminder",
  "account_deleted",
]);

/** One email to one person, as a caller hands it over. */
export interface LoggedEmail {
  kind: EmailKind;
  /** The recipient's address. Stored in the log for 180 days, never written to the console. */
  to: string;
  /** The account the email is for, when it is for one. */
  profileId?: string | null;
  /** Whoever made it happen (the inviter, the teacher who granted access), when that is a person. */
  causedBy?: string | null;
  subject: string;
  html: string;
  text: string;
  /**
   * Resend sends the same key at most once in 24 hours. Build it from what the email is about,
   * never the address. Leave it out for a send that should always go: it becomes
   * `<kind>:<log row id>`.
   */
  idempotencyKey?: string;
}

/** Why a send did not go: an EmailError kind, or the log could not be written. */
export type LoggedEmailErrorKind = EmailErrorKind | "log_unavailable";

/**
 * - `sent`: Resend (or the local Mailpit) took it. `resendId` is the provider's id.
 * - `suppressed`: the address is on the do-not-send list; nothing was sent.
 * - `failed`: nothing was sent. `retryable` says whether trying again later can help;
 *   `retryAfterSeconds` is Resend's Retry-After when it gave one. `logId` is null only when the
 *   log row could not be written.
 */
export type SendLoggedEmailResult =
  | { status: "sent"; logId: string; resendId: string }
  | { status: "suppressed"; logId: string }
  | {
      status: "failed";
      logId: string | null;
      errorKind: LoggedEmailErrorKind;
      retryable: boolean;
      retryAfterSeconds?: number;
    };

/** The log's side of a send. `createEmailLogStore` (src/lib/supabase/emailLog.ts) is the real one. */
export interface EmailLogStore {
  /** Writes the row; `suppressed` means send nothing. */
  start(entry: {
    kind: EmailKind;
    to: string;
    profileId: string | null;
    causedBy: string | null;
  }): Promise<{ id: string; status: "queued" | "suppressed" }>;
  /** Moves a queued row to sent (with Resend's id) or failed (with the error kind). */
  finish(id: string, outcome: { resendId: string } | { errorKind: string }): Promise<void>;
}

export interface SendLoggedEmailDeps {
  mailer: Mailer;
  log: EmailLogStore;
}

/** A `sendLoggedEmail` with its dependencies fixed; what the senders take, for their tests. */
export type LoggedEmailSender = (email: LoggedEmail) => Promise<SendLoggedEmailResult>;

function logFailure(step: string, error: unknown): void {
  // Never an error's message, which could carry an address.
  const { code, status, kind, name } = (error ?? {}) as {
    code?: string;
    status?: number;
    kind?: string;
    name?: string;
  };
  console.error(`[email] ${step} failed`, { name, kind, status, code });
}

function failure(error: unknown) {
  if (error instanceof EmailError) {
    return {
      errorKind: error.kind,
      retryable: error.retryable,
      ...(error.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: error.retryAfterSeconds }),
    };
  }
  // Something other than the Mailer threw. Treat it like an outage, as the reminders always have.
  return { errorKind: "unavailable" as const, retryable: true };
}

/** `sendLoggedEmail` bound to its dependencies. */
export function createLoggedEmailSender(deps: SendLoggedEmailDeps): LoggedEmailSender {
  return async (email) => {
    let entry: { id: string; status: "queued" | "suppressed" };
    try {
      entry = await deps.log.start({
        kind: email.kind,
        to: email.to,
        profileId: email.profileId ?? null,
        causedBy: email.causedBy ?? null,
      });
    } catch (error) {
      logFailure("logging a send", error);
      return { status: "failed", logId: null, errorKind: "log_unavailable", retryable: true };
    }
    if (entry.status === "suppressed") return { status: "suppressed", logId: entry.id };

    let resendId: string;
    try {
      const sent = await deps.mailer.send({
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        idempotencyKey: email.idempotencyKey ?? `${email.kind}:${entry.id}`,
      });
      resendId = sent.id;
    } catch (error) {
      const failed = failure(error);
      await deps.log.finish(entry.id, { errorKind: failed.errorKind }).catch((recordError) => {
        logFailure("recording a send", recordError);
      });
      return { status: "failed", logId: entry.id, ...failed };
    }

    await deps.log.finish(entry.id, { resendId }).catch((error) => {
      logFailure("recording a send", error);
    });
    return { status: "sent", logId: entry.id, resendId };
  };
}

/**
 * Sends one email and logs it. Without `deps` it uses this deployment's mailer (`getMailer`) and
 * the email log through the service role; if those cannot be built (no secret key), it answers
 * `failed` / `log_unavailable` and sends nothing. Never throws.
 */
export async function sendLoggedEmail(
  email: LoggedEmail,
  deps?: SendLoggedEmailDeps,
): Promise<SendLoggedEmailResult> {
  let resolved: SendLoggedEmailDeps;
  try {
    resolved = deps ?? defaultDeps();
  } catch (error) {
    logFailure("reaching the email log", error);
    return { status: "failed", logId: null, errorKind: "log_unavailable", retryable: true };
  }
  return createLoggedEmailSender(resolved)(email);
}

function defaultDeps(): SendLoggedEmailDeps {
  return { mailer: getMailer(), log: createEmailLogStore(createSupabaseServiceClient()) };
}
