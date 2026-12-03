import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import type { RateLimit, RateLimitStore } from "@/lib/rateLimit/store";
import { clientIp, type RequestHeaders, type SignInRateLimitResult } from "./signInRateLimit";
import { createTryLimiter, type TryLimiter } from "./tryLimit";

const FIFTEEN_MINUTES = 15 * 60_000;
const ONE_HOUR = 60 * 60_000;

/**
 * How many times the account page's email change may be tried (#704). Each try checks the
 * account's current password, so it is counted like a password try, keyed by the account's own
 * address (never the new one, which the person chooses freely):
 *
 * - **perPair**, one caller on one account: five per fifteen minutes. Plenty for a mistyped
 *   password; little for a guesser holding someone's open session.
 * - **perAddress**, one account from every network: ten an hour, the ceiling on guessing one
 *   account's password through this form.
 * - **perCaller**, one caller across accounts: thirty per fifteen minutes.
 *
 * Fails closed, like every password limit: a store that cannot answer refuses the try.
 */
export const EMAIL_CHANGE_LIMITS = {
  perCaller: { attempts: 30, windowMs: FIFTEEN_MINUTES },
  perPair: { attempts: 5, windowMs: FIFTEEN_MINUTES },
  perAddress: { attempts: 10, windowMs: ONE_HOUR },
} as const satisfies Record<string, RateLimit>;

export const EMAIL_CHANGE_TRIES_SPENT =
  "Too many tries at changing your sign-in email. Wait a while, then try again.";
export const EMAIL_CHANGE_RATE_LIMITED =
  "Too many tries from this network. Wait a few minutes, then try again.";
export const EMAIL_CHANGE_UNAVAILABLE =
  "Your sign-in email cannot be changed just now. Try again in a moment.";

/** The email-change counters, on the shared store (#234). See `createTryLimiter`. */
export function createEmailChangeLimiter(
  store: RateLimitStore,
  limits: typeof EMAIL_CHANGE_LIMITS = EMAIL_CHANGE_LIMITS,
): TryLimiter {
  return createTryLimiter(store, {
    buckets: {
      caller: "email_change",
      pair: "email_change_pair",
      address: "email_change_account",
    },
    limits,
    spent: EMAIL_CHANGE_TRIES_SPENT,
    rateLimited: EMAIL_CHANGE_RATE_LIMITED,
    unavailable: EMAIL_CHANGE_UNAVAILABLE,
    what: "email change",
    scope: "email-change",
  });
}

let sharedLimiter: TryLimiter | undefined;

/** Counts one email-change try on the account at `email`, from this request. */
export function takeEmailChangeAttempt(
  requestHeaders: RequestHeaders,
  email: string,
  limiter: TryLimiter = (sharedLimiter ??= createEmailChangeLimiter(sharedRateLimitStore())),
): Promise<SignInRateLimitResult> {
  return limiter.take(clientIp(requestHeaders), email);
}
