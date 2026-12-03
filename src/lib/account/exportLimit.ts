import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import type { RateLimit, RateLimitStore } from "@/lib/rateLimit/store";

/**
 * How often one account may download its data (#706): once in ten minutes. A download reads every
 * quiz, question and result the account holds, so a held-down button or a script must not turn it
 * into load on the database. Nobody needs two copies of the same data inside ten minutes.
 */
export const ACCOUNT_EXPORT_LIMIT = {
  attempts: 1,
  windowMs: 10 * 60_000,
} as const satisfies RateLimit;

export type AccountExportAllowance = "ok" | "rate_limited" | "unavailable";

/**
 * Counts one download for `userId` (an account id, never an address). Never throws, and fails
 * closed: no answer from the limiter means no download.
 */
export async function takeAccountExport(
  userId: string,
  store: RateLimitStore = sharedRateLimitStore(),
): Promise<AccountExportAllowance> {
  try {
    return (await store.hit("account_export", userId, ACCOUNT_EXPORT_LIMIT))
      ? "ok"
      : "rate_limited";
  } catch (error) {
    console.error("[account] the shared rate limiter could not answer, so nothing was exported", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return "unavailable";
  }
}
