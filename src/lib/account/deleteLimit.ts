import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import type { RateLimit, RateLimitStore } from "@/lib/rateLimit/store";

/**
 * How often one account may try to confirm "Delete your account" (#708): 5 tries in 15 minutes,
 * each try counted whether the typed address matched or not. It keeps a held-down button or a
 * script from hammering the request, and from using the form to guess at the address.
 */
export const ACCOUNT_DELETE_LIMIT = {
  attempts: 5,
  windowMs: 15 * 60_000,
} as const satisfies RateLimit;

export type AccountDeleteAllowance = "ok" | "rate_limited" | "unavailable";

/**
 * Counts one try for `userId` (an account id, never an address). Never throws, and fails closed:
 * no answer from the limiter means no deletion is asked for.
 */
export async function takeAccountDelete(
  userId: string,
  store: RateLimitStore = sharedRateLimitStore(),
): Promise<AccountDeleteAllowance> {
  try {
    return (await store.hit("account_delete", userId, ACCOUNT_DELETE_LIMIT))
      ? "ok"
      : "rate_limited";
  } catch (error) {
    console.error("[account] the shared rate limiter could not answer, so nothing was asked", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return "unavailable";
  }
}
