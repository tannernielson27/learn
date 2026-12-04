import type { EmailCategory } from "@/lib/email/kinds";
import { verifyUnsubscribeToken } from "@/lib/email/unsubscribe";
import type { UnsubscribeAttempt } from "./unsubscribeLimit";

/**
 * What both unsubscribe paths do (#707): the confirm page's button and a mail client's one-click
 * post. In order: count the attempt (before the token is looked at), check the signed token, then
 * switch the category off through the service role.
 *
 * - `done`: the category is off. The same answer whether or not the account still exists, so a
 *   link says nothing about who has an account.
 * - `invalid`: the link does not work (tampered, expired, another category, or no secret on this
 *   deployment, which fails closed).
 * - `rate_limited` / `unavailable`: try again later.
 *
 * Logs carry an outcome and an error name at most: never the token, the account or an address.
 */
export type UnsubscribeOutcome =
  | { status: "done"; category: EmailCategory }
  | { status: "invalid" }
  | { status: "rate_limited" }
  | { status: "unavailable" };

export interface UnsubscribeDeps {
  secret: string | null;
  now: Date;
  allow: () => Promise<UnsubscribeAttempt>;
  switchOff: (userId: string, category: EmailCategory) => Promise<void>;
}

export async function unsubscribeWithToken(
  token: unknown,
  deps: UnsubscribeDeps,
): Promise<UnsubscribeOutcome> {
  const attempt = await deps.allow();
  if (!attempt.ok) return { status: attempt.reason };
  if (!deps.secret) return { status: "invalid" };
  const verified = verifyUnsubscribeToken(token, { secret: deps.secret, now: deps.now });
  if (!verified.ok) return { status: "invalid" };
  try {
    await deps.switchOff(verified.userId, verified.category);
  } catch (error) {
    console.error("[email] an unsubscribe was not saved", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return { status: "unavailable" };
  }
  return { status: "done", category: verified.category };
}
