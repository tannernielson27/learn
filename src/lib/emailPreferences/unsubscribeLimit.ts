import { clientIp, type RequestHeaders } from "@/lib/auth/signInRateLimit";
import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import type { RateLimit, RateLimitStore } from "@/lib/rateLimit/store";

/**
 * How often one caller may post an unsubscribe (#707): thirty in ten minutes. A person needs one
 * press; a mail provider's one-click post comes from its own servers, which many recipients share,
 * so the limit is loose. The token is signed, so this does not stand between a guesser and an
 * account; it stands between a script and the database. It is checked before the token, so being
 * refused says nothing about any link.
 */
export const EMAIL_UNSUBSCRIBE_LIMIT = {
  attempts: 30,
  windowMs: 10 * 60_000,
} as const satisfies RateLimit;

export type UnsubscribeAttempt =
  { ok: true } | { ok: false; reason: "rate_limited" | "unavailable" };

/**
 * Counts one post from this caller on the shared store. Off Vercel there is no caller to key on,
 * so nothing is counted, as for every other limiter here. Never throws, and fails closed.
 */
export async function takeUnsubscribeAttempt(
  requestHeaders: RequestHeaders,
  store: RateLimitStore = sharedRateLimitStore(),
): Promise<UnsubscribeAttempt> {
  const ip = clientIp(requestHeaders);
  if (ip === null) return { ok: true };
  try {
    if (await store.hit("email_unsubscribe", ip, EMAIL_UNSUBSCRIBE_LIMIT)) return { ok: true };
    return { ok: false, reason: "rate_limited" };
  } catch (error) {
    console.error("[email] the shared rate limiter could not answer", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return { ok: false, reason: "unavailable" };
  }
}
