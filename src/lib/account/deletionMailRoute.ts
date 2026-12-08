/**
 * `POST /api/cron/account-deletion` (#708). The daily job `learn-account-deletion` deletes the
 * accounts past their day and queues the 2-day reminders in SQL, then calls this route through
 * pg_net with `Authorization: Bearer <CRON_SECRET>` (as the owner digest is called) to send what
 * it queued: kind `account_deletion_reminder` and kind `account_deleted`, both required.
 *
 * Each send goes through `sendLoggedEmail` with an idempotency key of the account, the notice and
 * the day, and is recorded with `record_account_deletion_mail` only once the mailer took it (or
 * the address is on the do-not-send list, where trying again cannot help), so a failed send is
 * tried again on the next run. Recording a done notice hashes the address in its log row.
 *
 * Nothing in the request chooses anything. The reply is counts only; no line it logs carries an
 * address or a name.
 */
import { clientIp } from "@/lib/auth/signInRateLimit";
import type { LoggedEmailSender } from "@/lib/email/send";
import {
  accountDeletionIdempotencyKey,
  renderAccountDeletionEmail,
} from "@/lib/email/templates/accountDeletion";
import type { RequestHeaders } from "@/lib/http/siteOrigin";
import type { RateLimit, RateLimitStore } from "@/lib/rateLimit/store";
import {
  CRON_LIMITS,
  MIN_SECRET_LENGTH,
  bearerMatches,
  type CronLimiter,
} from "@/lib/reminders/cronRoute";
import type { AccountDeletionMailStore } from "@/lib/supabase/accountDeletion";
import { DELETE_ACCOUNT_PATH } from "./deletion";

export type DeletionMailLog = (message: string, details: Record<string, unknown>) => void;

export interface DeletionMailDeps {
  /** CRON_SECRET. */
  secret: string | undefined;
  store: () => AccountDeletionMailStore;
  send: () => LoggedEmailSender;
  origin: (headers: RequestHeaders) => string;
  limiter: CronLimiter;
  log?: DeletionMailLog;
}

/** The most emails one run sends; the rest stay queued for tomorrow. */
export const DELETION_MAIL_BATCH = 50;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export const DELETION_MAIL_LIMITS = {
  denied: CRON_LIMITS.denied,
  runs: { attempts: 6, windowMs: 60 * 60_000 },
} as const satisfies Record<"denied" | "runs", RateLimit>;

export function createDeletionMailLimiter(
  store: RateLimitStore,
  limits: Readonly<Record<"denied" | "runs", RateLimit>> = DELETION_MAIL_LIMITS,
): CronLimiter {
  return {
    takeDenied: (caller) => store.hit("cron_denied", caller, limits.denied),
    takeRun: () => store.hit("cron_runs", "account_deletion", limits.runs),
  };
}

function reply(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

function failure(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message.slice(0, 120).replace(/\S+@\S+/g, "[address]")}`
    : "unknown";
}

const consoleLog: DeletionMailLog = (message, details) => console.error(message, details);

export async function handleDeletionMail(
  request: Request,
  deps: DeletionMailDeps,
): Promise<Response> {
  const log = deps.log ?? consoleLog;
  const secret = deps.secret?.trim() ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    log("[account-deletion] CRON_SECRET is not set, or is too short", {
      minLength: MIN_SECRET_LENGTH,
    });
    return reply({ error: "not_configured" }, 503);
  }
  if (!bearerMatches(request.headers.get("authorization"), secret)) {
    const caller = clientIp(request.headers) ?? "local";
    try {
      if (!(await deps.limiter.takeDenied(caller))) return reply({ error: "rate_limited" }, 429);
    } catch (error) {
      log("[account-deletion] the shared rate limiter could not answer", {
        error: failure(error),
      });
    }
    return reply({ error: "unauthorized" }, 401);
  }
  try {
    if (!(await deps.limiter.takeRun())) return reply({ error: "rate_limited" }, 429);
  } catch (error) {
    log("[account-deletion] the shared rate limiter could not answer", { error: failure(error) });
    return reply({ error: "rate_limit_unavailable" }, 503);
  }

  const store = deps.store();
  let due: Awaited<ReturnType<AccountDeletionMailStore["due"]>>;
  try {
    due = await store.due();
  } catch (error) {
    log("[account-deletion] the queue could not be read", { error: failure(error) });
    return reply({ error: "failed" }, 500);
  }

  const link = new URL(DELETE_ACCOUNT_PATH, deps.origin(request.headers)).toString();
  const send = deps.send();
  const counts = {
    due: due.length,
    sent: 0,
    suppressed: 0,
    failed: 0,
    unrecorded: 0,
    deferred: Math.max(due.length - DELETION_MAIL_BATCH, 0),
  };
  for (const row of due.slice(0, DELETION_MAIL_BATCH)) {
    const kind = row.kind === "reminder" ? "account_deletion_reminder" : "account_deleted";
    const result = await send({
      kind,
      to: row.email,
      // A done notice's account is gone; the log row names nobody.
      profileId: row.kind === "reminder" ? row.profileId : null,
      ...renderAccountDeletionEmail(kind, row.deleteAfter, link),
      idempotencyKey: accountDeletionIdempotencyKey(kind, row.profileId, row.deleteAfter),
    });
    if (result.status === "failed") {
      counts.failed += 1;
      log("[account-deletion] a notice did not send; it stays queued", {
        mail: row.id,
        kind: result.errorKind,
      });
      continue;
    }
    if (result.status === "sent") counts.sent += 1;
    else counts.suppressed += 1;
    try {
      await store.record(row.id, result.logId);
    } catch (error) {
      counts.unrecorded += 1;
      log("[account-deletion] sent, but the record failed", {
        mail: row.id,
        error: failure(error),
      });
    }
  }
  return reply(counts);
}
