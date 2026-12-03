import { clientIp, type RequestHeaders } from "@/lib/auth/signInRateLimit";
import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import type { RateLimit, RateLimitStore } from "@/lib/rateLimit/store";

/**
 * How often one network may submit a semester code in Billing (#663): ten in fifteen minutes,
 * the limit a beta pass page has (`src/lib/betaPass/redeemLimit.ts`). A founder needs one or two
 * tries. A code holds 60 random bits, so at this rate guessing one is out of reach for as long as
 * a code lives (30 days); the limit also keeps a script off the database. It is counted before
 * the code is read, so being refused says nothing about any code.
 *
 * `check_offer_code` is the server's alone (service role), so every check passes through this.
 */
export const OFFER_CODE_LIMIT = {
  attempts: 10,
  windowMs: 15 * 60_000,
} as const satisfies RateLimit;

export type OfferCodeAttempt = { ok: true } | { ok: false; reason: "rate_limited" | "unavailable" };

/**
 * Counts one submission from this request on the shared store. The caller is the address
 * `clientIp` trusts, never a header of the caller's choosing. Off Vercel there is no caller to
 * key on, so nothing is counted, as for every other limiter here. Never throws, and fails closed.
 */
export async function takeOfferCodeAttempt(
  requestHeaders: RequestHeaders,
  store: RateLimitStore = sharedRateLimitStore(),
): Promise<OfferCodeAttempt> {
  const ip = clientIp(requestHeaders);
  if (ip === null) return { ok: true };
  try {
    if (await store.hit("offer_code_redeem", ip, OFFER_CODE_LIMIT)) return { ok: true };
    return { ok: false, reason: "rate_limited" };
  } catch (error) {
    console.error("[billing] the shared rate limiter could not answer, so no code was checked", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return { ok: false, reason: "unavailable" };
  }
}
