import { safeNextPath } from "./nextPath";

export interface VerifyOtpParams {
  token_hash: string;
  type: "email";
}

/** What a link verifies as: a sign-in token, or one of an address change's two (#704). */
export type ConfirmLinkType = "email" | "email_change";

/** The slice of `supabase.auth.verifyOtp` this step needs; injected so it can be tested. */
export type VerifyOtp = (params: VerifyOtpParams) => Promise<{ error: unknown }>;

/** The three values a sign-in link carries, as a query string or a form hands them over. */
export interface ConfirmFields {
  token_hash?: unknown;
  type?: unknown;
  next?: unknown;
}

export type ReadConfirmLink =
  | { ok: true; tokenHash: string; type: ConfirmLinkType; next: string }
  | { ok: false; failed: string };

const MAX_TOKEN_HASH_LENGTH = 512;

/** A single string, or null: a repeated query value or a file in a form is not a link. */
function single(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Back to sign-in with a generic reason, never Supabase's message, and the safe `next` kept. */
function failedPath(next: string): string {
  return `/sign-in?${new URLSearchParams({ error: "link", next })}`;
}

/**
 * Reads a sign-in link without using it. `/auth/confirm` renders a button from this (#305), and
 * only the button's post spends the token.
 */
export function readConfirmLink(fields: ConfirmFields): ReadConfirmLink {
  const next = safeNextPath(single(fields.next));
  const tokenHash = single(fields.token_hash);
  const type = single(fields.type);
  if (
    !tokenHash ||
    tokenHash.length > MAX_TOKEN_HASH_LENGTH ||
    (type !== "email" && type !== "email_change")
  ) {
    return { ok: false, failed: failedPath(next) };
  }
  return { ok: true, tokenHash, type, next };
}

/**
 * Uses a sign-in link: verifies its token hash (which sets the session cookies) and answers the
 * path to send the person to. Any failure answers sign-in with a generic reason and keeps the safe
 * `next`, so a retry lands in the same place.
 */
export async function confirmLink(fields: ConfirmFields, verifyOtp: VerifyOtp): Promise<string> {
  return (await spendConfirmLink(fields, verifyOtp)).target;
}

/** `confirmLink`, also saying whether the link worked, for a caller with more to do when it did. */
export async function spendConfirmLink(
  fields: ConfirmFields,
  verifyOtp: VerifyOtp,
): Promise<{ ok: boolean; target: string }> {
  const link = readConfirmLink(fields);
  if (!link.ok) return { ok: false, target: link.failed };
  // A sign-in is never an address change's link, and the other way round.
  if (link.type !== "email") return { ok: false, target: failedPath(link.next) };

  try {
    const { error } = await verifyOtp({ token_hash: link.tokenHash, type: "email" });
    if (error) return { ok: false, target: failedPath(link.next) };
  } catch {
    return { ok: false, target: failedPath(link.next) };
  }
  return { ok: true, target: link.next };
}

/**
 * Where an address change's link lands (#704): the account page's Email section, saying which
 * of the two links this was, or that it did not work. Read by `EmailChangeResult`.
 */
export const EMAIL_CHANGE_RESULT_PATHS = {
  one: "/account?email_change=one#email",
  done: "/account?email_change=done#email",
  failed: "/account?email_change=failed#email",
} as const;

/** The slice of `supabase.auth.verifyOtp` an address change's link needs. */
export type VerifyEmailChange = (params: { token_hash: string; type: "email_change" }) => Promise<{
  data: { session?: unknown; user?: unknown } | null;
  error: unknown;
}>;

export type EmailChangeLinkResult =
  | { outcome: "one" | "failed"; target: string }
  | { outcome: "done"; target: string; user: unknown };

/**
 * Uses one of an address change's two links. GoTrue's secure email change answers the first link
 * opened with a message and no session, and the second with a session for the changed account:
 * that is how `one` and `done` are told apart. Any failure is `failed`, never GoTrue's message.
 */
export async function spendEmailChangeLink(
  fields: ConfirmFields,
  verifyOtp: VerifyEmailChange,
): Promise<EmailChangeLinkResult> {
  const failed = { outcome: "failed", target: EMAIL_CHANGE_RESULT_PATHS.failed } as const;
  const link = readConfirmLink(fields);
  if (!link.ok || link.type !== "email_change") return failed;
  try {
    const { data, error } = await verifyOtp({ token_hash: link.tokenHash, type: "email_change" });
    if (error) return failed;
    if (data?.session) {
      return { outcome: "done", target: EMAIL_CHANGE_RESULT_PATHS.done, user: data.user };
    }
    return { outcome: "one", target: EMAIL_CHANGE_RESULT_PATHS.one };
  } catch {
    return failed;
  }
}
