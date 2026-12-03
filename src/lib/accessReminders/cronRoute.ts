/**
 * `POST /api/cron/access-reminders` (#665, ADR 0020). pg_cron calls it once a day, at 15:05 UTC
 * (08:05 MST, 09:05 MDT), through pg_net with `Authorization: Bearer <CRON_SECRET>`, the way it
 * calls the assignment reminders (ADR 0007, `src/lib/reminders/cronRoute.ts`).
 *
 * One run asks the database which reminders are due (`public.due_access_reminders`, migration
 * 20261205000100): a semester pass or a Program trial 7 days and 1 day before it ends, to the
 * person who started the workspace; a Program contract 30 days before, to them, and 60 and 30
 * days before, to support@learnursing.app. Each is worded by `renderAccessReminder`, sent through
 * the app's Mailer (Resend in production, from EMAIL_FROM), and recorded with
 * `public.record_access_reminder` only after the provider accepted it, so a failed send is tried
 * again on the next run. One failure never stops the others: it is logged and counted.
 *
 * Nothing in the request chooses anything. The reply is counts only, never an address or a name,
 * and the log names a grant's id and an error's kind, never an address or a workspace. The secret
 * and the two limits work as on the reminder route.
 */
import { clientIp, type RequestHeaders } from "@/lib/auth/signInRateLimit";
import { EmailError, type Mailer } from "@/lib/email";
import {
  accessReminderIdempotencyKey,
  renderAccessReminder,
} from "@/lib/email/templates/accessReminder";
import type { RateLimit, RateLimitStore } from "@/lib/rateLimit/store";
import {
  CRON_LIMITS,
  MIN_SECRET_LENGTH,
  bearerMatches,
  type CronLimiter,
} from "@/lib/reminders/cronRoute";

/** The most emails one run sends; the rest are still due tomorrow. */
export const ACCESS_REMINDER_BATCH = 50;

/** Where the founder subscribes: the workspace page's Billing section. */
export const BILLING_PATH = "/author/workspace#billing-heading";

/** One row of `public.due_access_reminders`. */
export interface DueAccessReminder {
  grantId: string;
  reminder: string;
  grantKind: string;
  endsAt: string;
  founderEmail: string | null;
  workspaceName: string;
  contractRef: string | null;
}

export interface AccessReminderStore {
  /** Rejects when the database cannot answer; the error names the function and the code. */
  due(): Promise<DueAccessReminder[]>;
  /** True when recorded; false when it already was, for that end. */
  record(entry: {
    grantId: string;
    reminder: string;
    endsAt: string;
    messageId: string;
  }): Promise<boolean>;
}

export type AccessReminderLog = (message: string, details: Record<string, unknown>) => void;

export interface AccessReminderCronDeps {
  /** CRON_SECRET. */
  secret: string | undefined;
  store: () => AccessReminderStore;
  mailer: () => Mailer;
  origin: (headers: RequestHeaders) => string;
  limiter: CronLimiter;
  log?: AccessReminderLog;
  now?: () => Date;
}

export interface AccessReminderCounts {
  due: number;
  sent: number;
  /** The send failed; still due, so tried again tomorrow. */
  failed: number;
  /** A row this code cannot word (an unknown reminder, a founder with no address). */
  skipped: number;
  /** Sent, but the record failed: it may be sent once more tomorrow. */
  unrecorded: number;
  /** Over the batch; still due. */
  deferred: number;
}

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** pg_cron runs it once a day; an owner checking by hand needs a few more. */
export const ACCESS_REMINDER_LIMITS = {
  denied: CRON_LIMITS.denied,
  runs: { attempts: 6, windowMs: 60 * 60_000 },
} as const satisfies Record<"denied" | "runs", RateLimit>;

/** Wrong secrets share the other cron routes' per-caller budget; runs are counted on their own. */
export function createAccessReminderLimiter(
  store: RateLimitStore,
  limits: Readonly<Record<"denied" | "runs", RateLimit>> = ACCESS_REMINDER_LIMITS,
): CronLimiter {
  return {
    takeDenied: (caller) => store.hit("cron_denied", caller, limits.denied),
    takeRun: () => store.hit("cron_runs", "access_reminders", limits.runs),
  };
}

function reply(body: object, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

/** An error's name and message, with anything that looks like an address masked. */
function failure(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  return `${error.name}: ${error.message}`.slice(0, 160).replace(/\S+@\S+/g, "[address]");
}

const consoleLog: AccessReminderLog = (message, details) => console.error(message, details);

async function refuseWrongSecret(
  request: Request,
  limiter: CronLimiter,
  log: AccessReminderLog,
): Promise<Response> {
  const caller = clientIp(request.headers) ?? "local";
  try {
    if (!(await limiter.takeDenied(caller))) return reply({ error: "rate_limited" }, 429);
  } catch (error) {
    log("[access-reminders] the shared rate limiter could not answer", { error: failure(error) });
  }
  return reply({ error: "unauthorized" }, 401);
}

/** An authorised run that cannot be counted does not run (fails closed), as on the reminders. */
async function countRun(
  limiter: CronLimiter,
  log: AccessReminderLog,
): Promise<"allowed" | Response> {
  try {
    return (await limiter.takeRun()) ? "allowed" : reply({ error: "rate_limited" }, 429);
  } catch (error) {
    log("[access-reminders] the shared rate limiter could not answer", { error: failure(error) });
    return reply({ error: "rate_limit_unavailable" }, 503);
  }
}

type Outcome = "sent" | "failed" | "skipped" | "unrecorded";

async function sendOne(
  row: DueAccessReminder,
  context: {
    store: AccessReminderStore;
    mailer: Mailer;
    billingLink: string;
    now: Date;
    log: AccessReminderLog;
  },
): Promise<Outcome> {
  const where = { grant: row.grantId, reminder: row.reminder };
  const email = renderAccessReminder({
    ...row,
    billingLink: context.billingLink,
    now: context.now,
  });
  if (!email) {
    context.log("[access-reminders] skipped a reminder it cannot word", where);
    return "skipped";
  }

  let messageId: string;
  try {
    const sent = await context.mailer.send({
      ...email,
      idempotencyKey: accessReminderIdempotencyKey(row),
    });
    messageId = sent.id;
  } catch (error) {
    context.log("[access-reminders] a send failed; it stays due", {
      ...where,
      kind: error instanceof EmailError ? error.kind : "unknown",
      error: failure(error),
    });
    return "failed";
  }

  try {
    await context.store.record({
      grantId: row.grantId,
      reminder: row.reminder,
      endsAt: row.endsAt,
      messageId,
    });
    return "sent";
  } catch (error) {
    context.log("[access-reminders] sent, but the record failed", {
      ...where,
      error: failure(error),
    });
    return "unrecorded";
  }
}

async function run(
  request: Request,
  deps: AccessReminderCronDeps,
  log: AccessReminderLog,
): Promise<Response> {
  const store = deps.store();
  let due: DueAccessReminder[];
  try {
    due = await store.due();
  } catch (error) {
    log("[access-reminders] the due list could not be read", { error: failure(error) });
    return reply({ error: "failed" }, 500);
  }

  const context = {
    store,
    mailer: deps.mailer(),
    billingLink: `${deps.origin(request.headers).replace(/\/+$/, "")}${BILLING_PATH}`,
    now: (deps.now ?? (() => new Date()))(),
    log,
  };
  const counts: AccessReminderCounts = {
    due: due.length,
    sent: 0,
    failed: 0,
    skipped: 0,
    unrecorded: 0,
    deferred: Math.max(due.length - ACCESS_REMINDER_BATCH, 0),
  };
  for (const row of due.slice(0, ACCESS_REMINDER_BATCH)) {
    const outcome = await sendOne(row, context);
    counts[outcome] += 1;
    if (outcome === "unrecorded") counts.sent += 1;
  }
  if (counts.failed + counts.skipped + counts.unrecorded + counts.deferred > 0) {
    log("[access-reminders] run finished", { ...counts });
  }
  return reply(counts);
}

export async function handleAccessReminderCron(
  request: Request,
  deps: AccessReminderCronDeps,
): Promise<Response> {
  const log = deps.log ?? consoleLog;
  const secret = deps.secret?.trim() ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    log("[access-reminders] CRON_SECRET is not set, or is too short", {
      minLength: MIN_SECRET_LENGTH,
    });
    return reply({ error: "not_configured" }, 503);
  }

  if (!bearerMatches(request.headers.get("authorization"), secret)) {
    return refuseWrongSecret(request, deps.limiter, log);
  }
  const counted = await countRun(deps.limiter, log);
  if (counted !== "allowed") return counted;

  return run(request, deps, log);
}
