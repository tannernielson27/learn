/**
 * The browser's half of autosave (#208): one answer to `POST /api/assignments/save`, read back as
 * a `SaveResult` the autosaver understands. Holds no key and no scoring; a student's screen imports
 * it. The route's own half is `saveRoute.ts`, which a browser must never import.
 */
import { FINAL_REFUSALS, asAttemptRefusal, type AttemptRefusal } from "./attemptRefusals";
import type { SaveOptions, SaveResult } from "./autosave";

export const ATTEMPT_SAVE_ROUTE = "/api/assignments/save";

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Browsers cap the bodies of all `keepalive` requests in flight together at 64 KiB and refuse one
 * over it. An answer is almost always far smaller; a bigger one is sent as an ordinary request.
 */
export const KEEPALIVE_BODY_LIMIT = 60_000;

/** The bytes of one save's body, as `postAttemptAnswer` sends it (the autosaver's keepalive budget). */
export function saveBodyBytes(attemptId: string, itemId: string, response: unknown): number {
  return new TextEncoder().encode(bodyOf(attemptId, itemId, response)).byteLength;
}

function bodyOf(attemptId: string, itemId: string, response: unknown): string {
  return JSON.stringify({ attemptId, itemId, response });
}

async function refusalOf(response: Response): Promise<AttemptRefusal> {
  try {
    const body = (await response.json()) as { refusal?: unknown };
    return asAttemptRefusal(body.refusal) ?? "failed";
  } catch {
    return "failed";
  }
}

/**
 * Saves one answer. A network failure is a retry, never a thrown error. With `keepalive` (the page
 * is hidden or going away) the request outlives the page; the route reads it like any other.
 */
export async function postAttemptAnswer(
  attemptId: string,
  itemId: string,
  response: unknown,
  options: Partial<SaveOptions> = {},
  send: Fetch = (input, init) => fetch(input, init),
): Promise<SaveResult> {
  const body = bodyOf(attemptId, itemId, response);
  const init: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    cache: "no-store",
  };
  const keepalive =
    options.keepalive === true && new TextEncoder().encode(body).byteLength <= KEEPALIVE_BODY_LIMIT;
  let reply: Response;
  try {
    reply = await send(ATTEMPT_SAVE_ROUTE, keepalive ? { ...init, keepalive: true } : init);
  } catch {
    if (!keepalive) return { ok: false, refusal: "failed", final: false };
    // The browser can refuse a keepalive request outright (other keepalive bodies in flight use up
    // the 64 KiB); an ordinary request still has the time the page has left.
    try {
      reply = await send(ATTEMPT_SAVE_ROUTE, init);
    } catch {
      return { ok: false, refusal: "failed", final: false };
    }
  }
  if (reply.ok) return { ok: true };
  const refusal = await refusalOf(reply);
  return { ok: false, refusal, final: FINAL_REFUSALS.has(refusal) };
}
