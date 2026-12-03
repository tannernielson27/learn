import { sharedRateLimitStore } from "@/lib/rateLimit/postgresStore";
import type { RateLimit, RateLimitStore } from "@/lib/rateLimit/store";

/**
 * How many people one owner may add, or send the invitation to again, in an hour (#687): 30.
 * Each is an account, a token and an email from the deployment's mailer (Resend's free plan sends
 * 100 a day), so a stolen owner session cannot turn the page into a mailing list.
 */
export const OWNER_ADD_LIMIT = {
  attempts: 30,
  windowMs: 60 * 60_000,
} as const satisfies RateLimit;

export type OwnerAllowance = "ok" | "rate_limited" | "unavailable";

export const OWNER_LIMIT_MESSAGES: Record<Exclude<OwnerAllowance, "ok">, string> = {
  rate_limited: "That is 30 in the last hour. Try again later.",
  unavailable: "Nothing was done. Try again in a minute.",
};

/**
 * Counts one add or send for `ownerId` (an account id, never an address). Never throws, and fails
 * closed: no answer means nothing is done.
 */
export async function takeOwnerAdd(
  ownerId: string,
  store: RateLimitStore = sharedRateLimitStore(),
): Promise<OwnerAllowance> {
  try {
    return (await store.hit("owner_add_person", ownerId, OWNER_ADD_LIMIT)) ? "ok" : "rate_limited";
  } catch (error) {
    console.error("[owner] the shared rate limiter could not answer, so nothing was done", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return "unavailable";
  }
}
