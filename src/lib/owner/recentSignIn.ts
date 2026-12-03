/**
 * Whether a session signed in recently enough for an owner action (ADR 0021 §5): every action on
 * the People page needs a sign-in within the last 15 minutes. Reading the page does not.
 *
 * "Signed in" is the session's own authentication time: the latest `timestamp` in the verified
 * access token's `amr` claim, which GoTrue sets when a password, a link or a code is used and
 * keeps unchanged when the token is refreshed. Not `iat`, which every refresh moves forward, and
 * not `auth.users.last_sign_in_at`, which a sign-in on another device would move.
 *
 * Pure: the caller passes claims it has already verified (`getClaims`).
 */

/** 15 minutes. */
export const RECENT_SIGN_IN_MS = 15 * 60 * 1000;

/** A token minted a little ahead of this server's clock still counts; one far ahead does not. */
const CLOCK_SKEW_MS = 60 * 1000;

/** The latest authentication time in the claims' `amr`, in milliseconds, or null. */
export function signedInAt(
  claims: { amr?: unknown; [claim: string]: unknown } | null | undefined,
): number | null {
  const amr = claims?.amr;
  if (!Array.isArray(amr)) return null;
  let latest: number | null = null;
  for (const entry of amr) {
    const timestamp = (entry as { timestamp?: unknown } | null)?.timestamp;
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) continue;
    const ms = timestamp * 1000;
    if (latest === null || ms > latest) latest = ms;
  }
  return latest;
}

/** Whether the session signed in within `windowMs` of `now`. No time is never recent. */
export function isRecentSignIn(
  claims: { amr?: unknown; [claim: string]: unknown } | null | undefined,
  now: number = Date.now(),
  windowMs: number = RECENT_SIGN_IN_MS,
): boolean {
  const at = signedInAt(claims);
  if (at === null) return false;
  return at <= now + CLOCK_SKEW_MS && now - at <= windowMs;
}
