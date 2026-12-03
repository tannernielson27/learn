/**
 * `POST /api/webhooks/resend` (#685, ADR 0021 §3). Resend calls it when an email it sent for us
 * is sent, delivered, delayed, bounced, complained about or failed; it moves the email log's row
 * on and puts hard-bounced and complaining addresses on the do-not-send list.
 *
 * 1. `RESEND_WEBHOOK_SECRET` unset, blank or decoding to nothing: 503, before the body is read,
 *    and one error line per server instance (not one per delivery). Resend retries later.
 * 2. The Svix signature (Resend signs with Svix) is checked on the raw body, exactly the bytes
 *    Resend signed (`request.text()`, never parsed and re-serialised): HMAC-SHA256 of
 *    `${svix-id}.${svix-timestamp}.${body}` keyed with the base64 after `whsec_`, compared in
 *    constant time with each `v1,<base64>` entry of `svix-signature`. A timestamp more than five
 *    minutes either side of now is refused, so a captured request cannot be replayed later.
 *    Anything wrong: 400 `invalid_signature`, the same body whatever was wrong. The JSON is not
 *    parsed until the signature holds.
 * 3. An event type outside `HANDLED_RESEND_EVENTS`, or one with no `data.email_id`: 200, nothing
 *    read or written.
 * 4. `set_email_status` by Resend's id. It only moves a row forward, so a repeat or an
 *    out-of-order event changes nothing (`unchanged`). No row (`not_found`) is an email this app
 *    never sent: Findamine shares the Resend account and its events arrive here too. Those get 200
 *    and no log line at all.
 * 5. A complaint, or a bounce whose type is permanent (hard), puts every recipient in `data.to`
 *    on the do-not-send list. A transient or undetermined bounce only marks the row. This runs on
 *    `unchanged` too, so a hard bounce after a soft one still suppresses, and a retry after a
 *    failed suppression finishes the job.
 *
 * Svix's event id is not stored: every write is idempotent (a status only moves forward, a
 * suppression that exists is kept), so a repeat costs one lookup and changes nothing.
 *
 * Response bodies are fixed strings. Log lines name the Svix message id, the event type, Resend's
 * email id and the outcome; never an address, a subject, a bounce message or the secret.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  EmailLogAdmin,
  SetEmailStatusOutcome,
  SuppressionReason,
  WebhookEmailStatus,
} from "@/lib/supabase/emailLog";

/** Each event the endpoint is subscribed to (docs/05 §7.7 step 8) and the status it sets. */
export const STATUS_FOR_EVENT = {
  "email.sent": "sent",
  "email.delivered": "delivered",
  "email.delivery_delayed": "delayed",
  "email.bounced": "bounced",
  "email.complained": "complained",
  "email.failed": "failed",
} as const satisfies Record<string, WebhookEmailStatus>;

export type HandledResendEvent = keyof typeof STATUS_FOR_EVENT;

export const HANDLED_RESEND_EVENTS = Object.keys(STATUS_FOR_EVENT) as HandledResendEvent[];

/** How far a signature's timestamp may be from now, either way. Svix's own default. */
export const TOLERANCE_SECONDS = 5 * 60;

export type ResendWebhookLog = (
  level: "info" | "warn" | "error",
  message: string,
  details: Record<string, unknown>,
) => void;

export type ResendWebhookStore = Pick<EmailLogAdmin, "setStatus" | "suppress">;

export interface ResendWebhookDeps {
  /** `RESEND_WEBHOOK_SECRET`, `whsec_<base64>`. */
  secret: string | undefined;
  /** Built only after the signature holds. */
  store: () => ResendWebhookStore;
  /** Milliseconds since the epoch. */
  now: () => number;
  log: ResendWebhookLog;
}

const HEADERS = { "Cache-Control": "no-store" } as const;
const CODE_LIKE = /^[a-z0-9_.-]{1,64}$/;
/** Postgres's invalid_parameter_value: the database refused the address itself. */
const REFUSED_ADDRESS = /: 22023$/;

let unsetSecretLogged = false;

function reply(body: object, status: number): Response {
  return Response.json(body, { status, headers: HEADERS });
}

/** The HMAC key: the base64 after `whsec_` (or the whole value without the prefix). */
function secretKey(secret: string | undefined): Buffer | null {
  const trimmed = secret?.trim() ?? "";
  const encoded = trimmed.startsWith("whsec_") ? trimmed.slice("whsec_".length) : trimmed;
  const key = Buffer.from(encoded, "base64");
  return key.length > 0 ? key : null;
}

export interface SvixSignatureInput {
  secret: string;
  id: string;
  timestamp: string;
  signature: string;
  body: string;
  nowSeconds: number;
}

/** Whether Resend (Svix) signed this body, recently. See the module comment, step 2. */
export function verifySvixSignature(input: SvixSignatureInput): boolean {
  const key = secretKey(input.secret);
  if (!key) return false;
  if (!/^\d{1,15}$/.test(input.timestamp)) return false;
  const timestamp = Number(input.timestamp);
  if (Math.abs(input.nowSeconds - timestamp) > TOLERANCE_SECONDS) return false;

  const expected = createHmac("sha256", key)
    .update(`${input.id}.${input.timestamp}.${input.body}`)
    .digest();
  let matched = false;
  for (const entry of input.signature.split(" ")) {
    const comma = entry.indexOf(",");
    if (comma < 0 || entry.slice(0, comma) !== "v1") continue;
    const given = Buffer.from(entry.slice(comma + 1), "base64");
    // No early return: every entry is compared, so timing says nothing about which one matched.
    if (given.length === expected.length && timingSafeEqual(given, expected)) matched = true;
  }
  return matched;
}

/** A bounce Resend calls permanent (or a provider calls hard). Transient and undetermined are not. */
export function isHardBounce(bounce: unknown): boolean {
  if (!bounce || typeof bounce !== "object") return false;
  const type = (bounce as { type?: unknown }).type;
  return typeof type === "string" && ["permanent", "hard"].includes(type.trim().toLowerCase());
}

function isHandled(type: unknown): type is HandledResendEvent {
  return typeof type === "string" && Object.hasOwn(STATUS_FOR_EVENT, type);
}

/** What goes in `error_kind`: a lower-case code from Resend, never a sentence. */
function errorKindOf(type: HandledResendEvent, data: Record<string, unknown>): string | undefined {
  let raw: unknown;
  if (type === "email.bounced") raw = (data.bounce as { type?: unknown } | undefined)?.type;
  else if (type === "email.failed") raw = (data.failed as { reason?: unknown } | undefined)?.reason;
  if (typeof raw !== "string") return undefined;
  const kind = raw.trim().toLowerCase();
  return CODE_LIKE.test(kind) ? kind : undefined;
}

function recipientsOf(data: Record<string, unknown>): string[] {
  const to = Array.isArray(data.to) ? data.to : [data.to];
  return to.filter((address): address is string => typeof address === "string" && address !== "");
}

function suppressionFor(
  type: HandledResendEvent,
  data: Record<string, unknown>,
): SuppressionReason | null {
  if (type === "email.complained") return "complained";
  if (type === "email.bounced" && isHardBounce(data.bounce)) return "bounced";
  return null;
}

export async function handleResendWebhook(
  request: Request,
  deps: ResendWebhookDeps,
): Promise<Response> {
  if (!deps.secret || !secretKey(deps.secret)) {
    if (!unsetSecretLogged) {
      unsetSecretLogged = true;
      deps.log("error", "RESEND_WEBHOOK_SECRET is not set; refusing every delivery", {});
    }
    return reply({ error: "webhook_not_configured" }, 503);
  }

  const id = request.headers.get("svix-id");
  const timestamp = request.headers.get("svix-timestamp");
  const signature = request.headers.get("svix-signature");
  const body = await request.text();
  const valid =
    !!id &&
    !!timestamp &&
    !!signature &&
    verifySvixSignature({
      secret: deps.secret,
      id,
      timestamp,
      signature,
      body,
      nowSeconds: Math.floor(deps.now() / 1000),
    });
  if (!valid) {
    deps.log("warn", "signature refused", {});
    return reply({ error: "invalid_signature" }, 400);
  }

  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    deps.log("warn", "signed body is not JSON", { event: id });
    return reply({ error: "invalid_payload" }, 400);
  }

  const type = (event as { type?: unknown } | null)?.type;
  if (!isHandled(type)) return reply({ received: true }, 200);
  const rawData = (event as { data?: unknown }).data;
  const data = rawData && typeof rawData === "object" ? (rawData as Record<string, unknown>) : {};
  const resendId = data.email_id;
  if (typeof resendId !== "string" || resendId === "") return reply({ received: true }, 200);

  const about = { event: id, type };
  const store = deps.store();
  let outcome: SetEmailStatusOutcome;
  try {
    outcome = await store.setStatus(resendId, STATUS_FOR_EVENT[type], errorKindOf(type, data));
  } catch (error) {
    deps.log("error", "updating the email status failed", { ...about, error: codeOf(error) });
    return reply({ error: "update_failed" }, 500);
  }
  if (outcome === "not_found") return reply({ received: true }, 200);

  const reason = suppressionFor(type, data);
  if (reason) {
    for (const address of recipientsOf(data)) {
      try {
        const added = await store.suppress(address, reason);
        if (added) deps.log("info", "address suppressed", { ...about, resendId, reason });
      } catch (error) {
        const code = codeOf(error);
        if (REFUSED_ADDRESS.test(code)) {
          deps.log("warn", "a recipient could not be suppressed", { ...about, resendId });
          continue;
        }
        deps.log("error", "suppressing an address failed", {
          ...about,
          resendId,
          error: code,
        });
        return reply({ error: "suppress_failed" }, 500);
      }
    }
  }
  return reply({ received: true }, 200);
}

/**
 * `createEmailLogStore`'s errors read `<function>: <Postgres code>`. Only that shape reaches the
 * log, so an error that somehow carried more (an address) cannot.
 */
function codeOf(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const match = /^([a-z_]+): ([A-Za-z0-9_]+)/.exec(message);
  return match ? `${match[1]}: ${match[2]}` : "unknown error";
}
