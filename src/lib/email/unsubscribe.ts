/**
 * One-click unsubscribe links (#707, RFC 8058).
 *
 * Every optional email (`./kinds.ts`) carries a link that switches its one category off for the
 * account it was sent to, with no sign-in. The link holds a token signed with
 * EMAIL_UNSUBSCRIBE_SECRET (server-only, docs/05):
 *
 *     v1.<base64url JSON {u: account id, c: category, e: expiry in epoch seconds}>.<base64url HMAC>
 *
 * The HMAC is SHA-256 over `v1.<payload>`, so the version, the account, the category and the
 * expiry are all signed; changing any of them breaks it. It is compared in constant time. A token
 * lasts 180 days: long enough for a reminder read late in a semester, short enough that an old
 * forwarded email stops working.
 *
 * Two addresses, both on the site's canonical origin:
 *
 * - `/email/unsubscribe?t=<token>`: a page that asks first (GET changes nothing, so a mail
 *   scanner that follows links switches nothing off). The footer link in the email.
 * - `/email/unsubscribe/one-click?t=<token>`: POST switches the category off at once. The
 *   `List-Unsubscribe` header names it, with `List-Unsubscribe-Post: List-Unsubscribe=One-Click`,
 *   so a mail client's own Unsubscribe button works without opening anything.
 *
 * Fails closed: with no secret (or one too short to trust) there is no link and no header. The
 * email still sends, and the server logs once that the secret is missing.
 *
 * Server-only (node:crypto, and the secret). Never logs a token, an account id or an address.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { isEmailCategory, type EmailCategory } from "./kinds";
import type { EmailUnsubscribeHeaders } from "./types";

export const UNSUBSCRIBE_TOKEN_VERSION = "v1";
export const UNSUBSCRIBE_TTL_SECONDS = 180 * 24 * 60 * 60;
/** `openssl rand -hex 32` gives 64; anything under 32 characters is refused. */
export const UNSUBSCRIBE_SECRET_MIN_LENGTH = 32;

export const UNSUBSCRIBE_PATH = "/email/unsubscribe";
export const ONE_CLICK_UNSUBSCRIBE_PATH = "/email/unsubscribe/one-click";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
/** Far longer than any real token; a longer value is refused before any work is done. */
const TOKEN_MAX = 512;

/** EMAIL_UNSUBSCRIBE_SECRET, or null when it is missing or too short to trust. */
export function readUnsubscribeSecret(
  value: string | undefined = process.env.EMAIL_UNSUBSCRIBE_SECRET,
): string | null {
  const secret = value?.trim() ?? "";
  return secret.length >= UNSUBSCRIBE_SECRET_MIN_LENGTH ? secret : null;
}

function mac(secret: string, signed: string): string {
  return createHmac("sha256", secret).update(signed).digest("base64url");
}

export interface UnsubscribeSubject {
  userId: string;
  category: EmailCategory;
}

/** A token for one account and one category, good for 180 days from `now`. */
export function signUnsubscribeToken(
  subject: UnsubscribeSubject,
  options: { secret: string; now: Date },
): string {
  const expires = Math.floor(options.now.getTime() / 1000) + UNSUBSCRIBE_TTL_SECONDS;
  const payload = Buffer.from(
    JSON.stringify({ u: subject.userId, c: subject.category, e: expires }),
  ).toString("base64url");
  const signed = `${UNSUBSCRIBE_TOKEN_VERSION}.${payload}`;
  return `${signed}.${mac(options.secret, signed)}`;
}

export type VerifiedUnsubscribe = ({ ok: true } & UnsubscribeSubject) | { ok: false };

const REFUSED: VerifiedUnsubscribe = { ok: false };

/**
 * The account and category a token names, or `{ ok: false }` for anything else: another version,
 * a wrong or missing signature, an expired token, a category that is not optional, an id that is
 * not one. Every refusal is the same answer, so the caller cannot tell them apart either.
 */
export function verifyUnsubscribeToken(
  token: unknown,
  options: { secret: string; now: Date },
): VerifiedUnsubscribe {
  if (typeof token !== "string" || token.length === 0 || token.length > TOKEN_MAX) return REFUSED;
  const parts = token.split(".");
  if (parts.length !== 3) return REFUSED;
  const [version, payload, signature] = parts as [string, string, string];
  if (version !== UNSUBSCRIBE_TOKEN_VERSION) return REFUSED;
  if (!BASE64URL.test(payload) || !BASE64URL.test(signature)) return REFUSED;

  const expected = Buffer.from(mac(options.secret, `${version}.${payload}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return REFUSED;

  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return REFUSED;
  }
  const { u, c, e } = (claims ?? {}) as { u?: unknown; c?: unknown; e?: unknown };
  if (typeof u !== "string" || !UUID.test(u)) return REFUSED;
  if (!isEmailCategory(c)) return REFUSED;
  if (typeof e !== "number" || !Number.isFinite(e)) return REFUSED;
  if (e * 1000 <= options.now.getTime()) return REFUSED;
  return { ok: true, userId: u.toLowerCase(), category: c };
}

/** The two addresses for one token. */
export interface UnsubscribeLink {
  /** The page that asks first: the footer link. */
  pageUrl: string;
  /** Where a mail client posts `List-Unsubscribe=One-Click`. */
  oneClickUrl: string;
}

/** Builds the link for one account and category, or null when there is no secret. */
export type UnsubscribeLinker = (
  profileId: string,
  category: EmailCategory,
) => UnsubscribeLink | null;

let warnedMissingSecret = false;

function warnMissingSecretOnce(): void {
  if (warnedMissingSecret) return;
  warnedMissingSecret = true;
  console.warn(
    "[email] EMAIL_UNSUBSCRIBE_SECRET is not set: optional emails go without an unsubscribe link",
  );
}

export function createUnsubscribeLinker(options: {
  secret: string | null;
  origin: string;
  now?: () => Date;
}): UnsubscribeLinker {
  const origin = options.origin.replace(/\/+$/, "");
  const now = options.now ?? (() => new Date());
  return (profileId, category) => {
    if (!options.secret) {
      warnMissingSecretOnce();
      return null;
    }
    const token = encodeURIComponent(
      signUnsubscribeToken({ userId: profileId, category }, { secret: options.secret, now: now() }),
    );
    return {
      pageUrl: `${origin}${UNSUBSCRIBE_PATH}?t=${token}`,
      oneClickUrl: `${origin}${ONE_CLICK_UNSUBSCRIBE_PATH}?t=${token}`,
    };
  };
}

/** The RFC 2369 and RFC 8058 headers for an optional email. */
export function unsubscribeHeaders(link: UnsubscribeLink): EmailUnsubscribeHeaders {
  return {
    "List-Unsubscribe": `<${link.oneClickUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}
