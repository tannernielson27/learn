import { createHmac, timingSafeEqual } from "node:crypto";
import { DEFAULT_AFTER_SIGN_IN, safeNextPath } from "./nextPath";
import { carriedClassCode, parseSignUpRole, type SignUpRole } from "./signUp";

/**
 * Continue with Google (#710). The pure half: the flag, the intent a person carries through
 * Google and back, and the rules for an account Google made. The calls live in the callback route
 * (`src/app/auth/callback`), the start action (`src/app/auth/google`) and the completion step
 * (`src/app/auth/finish`).
 */

/** `NEXT_PUBLIC_GOOGLE_SIGN_IN`: exactly "1" turns the button on. Anything else leaves it hidden. */
export function googleSignInEnabled(
  value: string | undefined = process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN,
): boolean {
  return value === "1";
}

/** Where Google, through Supabase, sends the person back with a PKCE code. */
export const GOOGLE_CALLBACK_PATH = "/auth/callback";

/** The short step a first-time Google account finishes on before anything else opens. */
export const FINISH_SIGN_UP_PATH = "/auth/finish";

/**
 * Set in `app_metadata` (only the service role writes it) once someone who signed up with Google
 * has accepted the Terms on the completion step. An email sign-up accepts them on its own form, so
 * only an account whose first provider was Google is ever asked.
 */
export const TERMS_ACCEPTED_KEY = "learn_terms_accepted";

/** What someone was doing when they pressed Continue with Google. */
export interface GoogleIntent {
  /** From sign-up's `?role=`: decides only which choice is ticked on the completion step. */
  role: SignUpRole | null;
  /** A class code carried from `/sign-up?code=`. Shape-checked only; joining checks it. */
  code: string | null;
  /** Where to go afterwards, always through `safeNextPath`. */
  next: string;
}

/** The intent posted with the button, every field checked as the sign-up page checks it. */
export function readGoogleIntent(form: Pick<FormData, "get">): GoogleIntent {
  const next = form.get("next");
  return {
    role: parseSignUpRole(form.get("role")),
    code: carriedClassCode(form.get("code")),
    next: safeNextPath(typeof next === "string" ? next : null),
  };
}

/** The cookie that carries the intent across the trip to Google. */
export const GOOGLE_INTENT_COOKIE = "learn_google_intent";
/** Ten minutes: long enough to choose an account at Google, short enough to be stale soon after. */
export const GOOGLE_INTENT_MAX_AGE_SECONDS = 600;
const INTENT_KEY_LABEL = "learn/google-intent/v1";

function intentKey(serverSecret: string): Buffer {
  if (serverSecret.trim() === "") throw new Error("The Google intent needs the server secret.");
  // A key of its own, derived from the server secret as the rate limiter's is (`keyDigest`).
  return createHmac("sha256", serverSecret).update(INTENT_KEY_LABEL, "utf8").digest();
}

function sign(body: string, serverSecret: string): string {
  return createHmac("sha256", intentKey(serverSecret)).update(body, "utf8").digest("base64url");
}

/**
 * The intent as `<body>.<signature>`: base64url JSON with an expiry, then an HMAC-SHA256 of the
 * body under a key derived from the server secret. Throws without a secret, so nothing is set.
 */
export function sealGoogleIntent(
  intent: GoogleIntent,
  serverSecret: string,
  now: number = Date.now(),
): string {
  const body = Buffer.from(
    JSON.stringify({ ...intent, exp: now + GOOGLE_INTENT_MAX_AGE_SECONDS * 1000 }),
    "utf8",
  ).toString("base64url");
  return `${body}.${sign(body, serverSecret)}`;
}

/**
 * The intent back from the cookie, or null when it is missing, malformed, forged, expired or
 * there is no secret to check it with. A good signature is not trusted blindly either: every field
 * is checked again exactly as it was on the way in.
 */
export function openGoogleIntent(
  value: string | null | undefined,
  serverSecret: string,
  now: number = Date.now(),
): GoogleIntent | null {
  if (!value || serverSecret.trim() === "") return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts as [string, string];
  const expected = Buffer.from(sign(body, serverSecret), "utf8");
  const given = Buffer.from(signature, "utf8");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const fields = raw as Record<string, unknown>;
  if (typeof fields.exp !== "number" || fields.exp < now) return null;
  return {
    role: parseSignUpRole(fields.role),
    code: carriedClassCode(fields.code),
    next: safeNextPath(typeof fields.next === "string" ? fields.next : null),
  };
}

interface Claims {
  app_metadata?: unknown;
  [claim: string]: unknown;
}

/**
 * Whether these verified claims belong to an account Google made that has not yet accepted the
 * Terms. Such an account sees nothing but the completion step (`src/proxy.ts`). An email account
 * that later signed in with Google keeps `provider: "email"` and is never asked.
 */
export function needsGoogleSignUp(claims: Claims | null | undefined): boolean {
  const metadata = claims?.app_metadata;
  if (typeof metadata !== "object" || metadata === null) return false;
  const fields = metadata as Record<string, unknown>;
  return fields.provider === "google" && fields[TERMS_ACCEPTED_KEY] !== true;
}

/** The completion step, carrying the intent as `/sign-up` carries it: in its query, rechecked there. */
export function finishSignUpPath(intent: GoogleIntent): string {
  const params = new URLSearchParams();
  if (intent.role) params.set("role", intent.role);
  if (intent.code) params.set("code", intent.code);
  if (intent.next !== DEFAULT_AFTER_SIGN_IN) params.set("next", intent.next);
  const query = params.toString();
  return query ? `${FINISH_SIGN_UP_PATH}?${query}` : FINISH_SIGN_UP_PATH;
}

/**
 * A class invite (`/c/<token>`) or a workspace invitation (`/w/<token>`). Each page has its own
 * accept button, so the completion step asks no role and sends the person back there to press it.
 */
export function isInviteNext(next: string): boolean {
  return /^\/[cw]\/[^/?#]/.test(next);
}

/** Which message sign-in shows when Google, or Supabase, sent the person back with an error. */
export type GoogleFailure = "google" | "google-no-account";

/**
 * `signup_disabled` is Supabase refusing to make a new account while "Allow new users to sign up"
 * is off (ADR 0009). Only the person holding that Google account sees it, so it says nothing about
 * anyone else's address.
 */
export function callbackFailure(params: Record<string, unknown>): GoogleFailure {
  return params.error_code === "signup_disabled" ? "google-no-account" : "google";
}

interface Identity {
  provider: string;
}

export function hasGoogleIdentity(identities: readonly Identity[]): boolean {
  return identities.some((identity) => identity.provider === "google");
}

/**
 * Disconnect is offered, and allowed, only when another way in remains: an email and password
 * identity. Never for the demo account, which stays password only.
 */
export function canDisconnectGoogle(identities: readonly Identity[], isDemo: boolean): boolean {
  if (isDemo) return false;
  return (
    hasGoogleIdentity(identities) && identities.some((identity) => identity.provider === "email")
  );
}
