import { afterConfirming, type NewlyConfirmed } from "./emailConfirmation";
import {
  callbackFailure,
  finishSignUpPath,
  needsGoogleSignUp,
  type GoogleIntent,
} from "./googleSignIn";
import { DEFAULT_AFTER_SIGN_IN } from "./nextPath";

interface Claims {
  sub?: unknown;
  email?: unknown;
  app_metadata?: unknown;
  [claim: string]: unknown;
}

/** The calls the callback makes, injected so it can be tested. */
export interface GoogleCallbackDeps {
  /** Who this browser was signed in as before the code replaced it, verified, or null. */
  signedInBefore(): Promise<string | null>;
  /** `supabase.auth.exchangeCodeForSession`: the PKCE verifier is in this browser's cookie. */
  exchange(code: string): Promise<{ error: unknown }>;
  /** The verified claims of the session the code has just made. */
  claims(): Promise<Claims | null | undefined>;
  /** Whether an address is the demo account's, which stays password only. */
  isDemo(email: string): boolean;
  /** Ends the session just made, on this browser only. */
  signOut(): Promise<unknown>;
  /** `markEmailConfirmed`: Google has verified the address. */
  markConfirmed(): Promise<NewlyConfirmed>;
  /** `endEarlierAccess` with the right deps. */
  endEarlierAccess(confirmed: NewlyConfirmed, before: string | null): Promise<boolean>;
  /** `signedInTarget`: the default swapped for this person's own home. */
  home(target: string): Promise<string>;
}

export interface CallbackParams {
  code?: unknown;
  error?: unknown;
  error_code?: unknown;
}

function failed(kind: string, intent: GoogleIntent | null): string {
  const next = intent?.next;
  return next && next !== DEFAULT_AFTER_SIGN_IN
    ? `/sign-in?error=${kind}&next=${encodeURIComponent(next)}`
    : `/sign-in?error=${kind}`;
}

function log(step: string, error: unknown): void {
  const { status, code } = (error ?? {}) as { status?: number; code?: string };
  // Never the address and never a message, which could quote the request.
  console.error(`[google] ${step} failed`, { status, code });
}

/**
 * Where Google sends someone back (#710), through Supabase, with a PKCE code. Returns the path to
 * redirect to; never throws.
 *
 * The same verified address is the same account: Supabase links a Google identity to the account
 * that already holds that address. That account may have been made with a password by anyone who
 * typed the address (it carries `learn_email_unconfirmed`); Google has just proved who holds the
 * address, so the callback does what an emailed link does (`markEmailConfirmed`,
 * `endEarlierAccess`): from a browser that was not signed in to it, the old password stops working
 * and its owner chooses one.
 *
 * An account Google has just made goes to the completion step, carrying the intent, before
 * anything else: it has not accepted the Terms. The proxy holds it there too.
 */
export async function completeGoogleCallback(
  params: CallbackParams,
  intent: GoogleIntent | null,
  deps: GoogleCallbackDeps,
): Promise<string> {
  if (params.error !== undefined || typeof params.code !== "string" || params.code === "") {
    return failed(callbackFailure(params as Record<string, unknown>), intent);
  }
  try {
    const before = await deps.signedInBefore();
    const exchanged = await deps.exchange(params.code);
    if (exchanged.error) {
      log("exchanging the code", exchanged.error);
      return failed("google", intent);
    }
    const claims = await deps.claims();
    if (typeof claims?.email === "string" && deps.isDemo(claims.email)) {
      await deps.signOut();
      return failed("google", intent);
    }
    if (needsGoogleSignUp(claims)) {
      return finishSignUpPath(intent ?? { role: null, code: null, next: DEFAULT_AFTER_SIGN_IN });
    }
    const confirmed = await deps.markConfirmed();
    await deps.endEarlierAccess(confirmed, before);
    const target = await deps.home(intent?.next ?? DEFAULT_AFTER_SIGN_IN);
    return afterConfirming(confirmed, before, target);
  } catch (error) {
    log("the callback", error);
    return failed("google", intent);
  }
}
