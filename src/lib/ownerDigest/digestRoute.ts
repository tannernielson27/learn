/**
 * `POST /api/cron/owner-digest` (#688, ADR 0021 §6). pg_cron calls it once a day at 14:00 UTC
 * through pg_net with `Authorization: Bearer <CRON_SECRET>`, the way it calls the reminder route
 * (ADR 0007); the secret and the two limits work as there (`cronRoute.ts`).
 *
 * One run asks `owner_digest_rows` what happened in the last 24 hours. With no sign-up, no bounce
 * and no free access ending, it sends nothing. Otherwise every platform owner gets one email, kind
 * `digest`, through `sendLoggedEmail`, with an idempotency key of the owner and the UTC day, so a
 * second run the same day is not a second email.
 *
 * Nothing in the request chooses anything. The reply is counts only; no line it logs carries an
 * address or a name.
 */
import { clientIp } from "@/lib/auth/signInRateLimit";
import type { LoggedEmailSender } from "@/lib/email/send";
import { renderOwnerDigestEmail } from "@/lib/email/templates/ownerDigest";
import type { RequestHeaders } from "@/lib/http/siteOrigin";
import { OWNER_PEOPLE_PATH } from "@/lib/owner/paths";
import type { RateLimit, RateLimitStore } from "@/lib/rateLimit/store";
import {
  CRON_LIMITS,
  MIN_SECRET_LENGTH,
  bearerMatches,
  type CronLimiter,
} from "@/lib/reminders/cronRoute";
import {
  DIGEST_WINDOW_MS,
  buildDigest,
  digestDay,
  type DigestRecipient,
  type DigestRow,
} from "./digest";

export type DigestLog = (message: string, details: Record<string, unknown>) => void;

export interface OwnerDigestDeps {
  /** CRON_SECRET. */
  secret: string | undefined;
  /** `owner_digest_rows` with the service role. Rejects when the call fails. */
  rows: (since: Date) => Promise<DigestRow[]>;
  /** `owner_digest_recipients`. Rejects when the call fails. */
  recipients: () => Promise<DigestRecipient[]>;
  /** `sendLoggedEmail` over this deployment's mailer and the email log. */
  send: () => LoggedEmailSender;
  origin: (headers: RequestHeaders) => string;
  limiter: CronLimiter;
  log?: DigestLog;
  now?: () => Date;
}

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** pg_cron runs it once a day; an owner checking by hand needs a few more. */
export const DIGEST_LIMITS = {
  denied: CRON_LIMITS.denied,
  runs: { attempts: 6, windowMs: 60 * 60_000 },
} as const satisfies Record<"denied" | "runs", RateLimit>;

/** Wrong secrets share the reminder route's per-caller budget; runs are counted on their own. */
export function createDigestLimiter(
  store: RateLimitStore,
  limits: Readonly<Record<"denied" | "runs", RateLimit>> = DIGEST_LIMITS,
): CronLimiter {
  return {
    takeDenied: (caller) => store.hit("cron_denied", caller, limits.denied),
    takeRun: () => store.hit("cron_runs", "owner_digest", limits.runs),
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

const consoleLog: DigestLog = (message, details) => console.error(message, details);

/** A wrong secret is refused either way; the limit only turns 401 into 429 for a guesser. */
async function refuseWrongSecret(
  request: Request,
  limiter: CronLimiter,
  log: DigestLog,
): Promise<Response> {
  const caller = clientIp(request.headers) ?? "local";
  try {
    if (!(await limiter.takeDenied(caller))) return reply({ error: "rate_limited" }, 429);
  } catch (error) {
    log("[owner-digest] the shared rate limiter could not answer", { error: failure(error) });
  }
  return reply({ error: "unauthorized" }, 401);
}

/** An authorised run that cannot be counted does not run (fails closed), as on the reminders. */
async function countRun(limiter: CronLimiter, log: DigestLog): Promise<"allowed" | Response> {
  try {
    return (await limiter.takeRun()) ? "allowed" : reply({ error: "rate_limited" }, 429);
  } catch (error) {
    log("[owner-digest] the shared rate limiter could not answer", { error: failure(error) });
    return reply({ error: "rate_limit_unavailable" }, 503);
  }
}

export async function handleOwnerDigest(
  request: Request,
  deps: OwnerDigestDeps,
): Promise<Response> {
  const log = deps.log ?? consoleLog;
  const secret = deps.secret?.trim() ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    log("[owner-digest] CRON_SECRET is not set, or is too short", {
      minLength: MIN_SECRET_LENGTH,
    });
    return reply({ error: "not_configured" }, 503);
  }
  if (!bearerMatches(request.headers.get("authorization"), secret)) {
    return refuseWrongSecret(request, deps.limiter, log);
  }
  const allowed = await countRun(deps.limiter, log);
  if (allowed !== "allowed") return allowed;

  const now = (deps.now ?? (() => new Date()))();
  let content: ReturnType<typeof buildDigest>;
  let recipients: DigestRecipient[];
  try {
    content = buildDigest(await deps.rows(new Date(now.getTime() - DIGEST_WINDOW_MS)));
    if (!content) return reply({ skipped: "nothing_to_report", sent: 0 });
    recipients = await deps.recipients();
  } catch (error) {
    log("[owner-digest] reading the digest failed", { error: failure(error) });
    return reply({ error: "failed" }, 500);
  }

  const peopleLink = new URL(OWNER_PEOPLE_PATH, deps.origin(request.headers)).toString();
  const email = renderOwnerDigestEmail(content, peopleLink);
  const send = deps.send();
  const day = digestDay(now);
  const counts = { owners: recipients.length, sent: 0, suppressed: 0, failed: 0 };
  for (const owner of recipients) {
    const result = await send({
      kind: "digest",
      to: owner.email,
      profileId: owner.profileId,
      ...email,
      idempotencyKey: `digest:${owner.profileId}:${day}`,
    });
    if (result.status === "sent") counts.sent += 1;
    // The digest always sends (EMAIL_KIND_POLICY); a skip would mean nothing went, like a suppression.
    else if (result.status === "suppressed" || result.status === "skipped") counts.suppressed += 1;
    else {
      counts.failed += 1;
      log("[owner-digest] a digest did not send", { kind: result.errorKind });
    }
  }
  return reply(counts);
}
