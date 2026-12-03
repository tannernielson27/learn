import { createHash } from "node:crypto";
import { z } from "zod";
import { sendLoggedEmail, type LoggedEmailSender } from "@/lib/email/send";
import {
  renderEmailChangeCurrentEmail,
  renderEmailChangedEmail,
  renderEmailChangeNewEmail,
} from "@/lib/email/templates/emailChange";
import {
  canonicalSiteOrigin,
  type DeploymentEnv,
  type RequestHeaders,
} from "@/lib/http/siteOrigin";
import { ACCOUNT_PATH } from "./accountPaths";
import { authConfirmLink } from "./authEmail";
import type { SignInRateLimitResult } from "./signInRateLimit";

/**
 * Changing the sign-in email from the account page (#704, ADR 0022 §3).
 *
 * The owner's rules: the current password is typed again first; the change is confirmed from both
 * the old and the new address (GoTrue's secure email change, `double_confirm_changes`); once it is
 * done the old address is told, with a line to write to support if it was not them; the demo
 * account is refused; an account with no password is told to set one first.
 *
 * How, in the pattern of `authEmail.ts` (#686): the service role's `auth.admin.generateLink` makes
 * the two tokens (`email_change_current`, `email_change_new`) and sends nothing, and the app's
 * mailer sends both emails through `sendLoggedEmail`, each logged under its own kind. GoTrue sends
 * none of the three emails.
 *
 * One quirk of GoTrue to know: for `email_change_new` the `hashed_token` it returns is the hash of
 * the *current* address and the code, while the token it stores (and `verifyOtp` looks up) is the
 * hash of the *new* address and the code (`internal/api/mail.go`). So the new address's link
 * carries `emailChangeTokenHash(newEmail, code)`, computed here the way GoTrue computes it.
 *
 * The old address has to be known again when the change completes, which may be on another device
 * and after GoTrue has replaced the address. It is kept in the account's `app_metadata`, which only
 * the service role can write, under `EMAIL_CHANGE_FROM_KEY`, and removed once the notice has gone
 * or the change is cancelled.
 *
 * Every outcome is an answer, never an exception. Log lines carry a step, a status and a code at
 * most: never an address, a token or a code.
 */

export const EMAIL_CHANGE_FROM_KEY = "learn_email_change_from";

export const EMAIL_CHANGE_DEMO =
  "The demo account is shared, so its sign-in email cannot be changed.";
export const EMAIL_CHANGE_NEEDS_PASSWORD =
  "Set a password first. Changing your sign-in email asks for it.";
export const EMAIL_CHANGE_ADDRESS_ERROR = "Enter the new email address, like name@school.edu.";
export const EMAIL_CHANGE_SAME = "That is already your sign-in email.";
export const EMAIL_CHANGE_WRONG_PASSWORD =
  "That password is not right. If you have never chosen one, choose a password first.";
export const EMAIL_CHANGE_NOT_STARTED =
  "The change could not be started. Check the new address, or try another one.";
export const EMAIL_CHANGE_NOT_SENT =
  "The confirmation emails could not be sent just now. Cancel the change and try again.";
export const EMAIL_CHANGE_NOT_CANCELLED =
  "The change could not be cancelled just now. Try again in a moment.";

// 254 is the longest address SMTP allows; GoTrue lowercases what it stores, so this does too.
const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
const MAX_PASSWORD_LENGTH = 72;

interface AuthFailure {
  code?: string;
  status?: number;
}

type Outcome = { error: unknown };

export interface EmailChangeAccount {
  userId: string;
  /** The address the account signs in with now, from the verified session. */
  email: string;
  /** The shared demo account. */
  demo: boolean;
  /** Whether the account signs in with a password at all (`hasPasswordSignIn`). */
  hasPassword: boolean;
}

export interface StartEmailChangeDeps {
  /** The request that asked; only for the origin, which is the canonical one regardless. */
  requestHeaders: RequestHeaders;
  /** For tests; defaults to the deployment's own variables. */
  env?: DeploymentEnv;
  /** Counts one try against the account's current address (`takeEmailChangeAttempt`). */
  take(email: string): Promise<SignInRateLimitResult>;
  /** Checks the password without touching this browser's session; see `checkCurrentPassword`. */
  checkPassword(credentials: { email: string; password: string }): Promise<Outcome>;
  /** The service role's `auth.admin.generateLink`. Sends nothing. */
  generateLink(params: {
    type: "email_change_current" | "email_change_new";
    email: string;
    newEmail: string;
  }): Promise<{
    data: {
      properties?: { hashed_token?: string | null; email_otp?: string | null } | null;
    } | null;
    error: AuthFailure | null;
  }>;
  /** Keeps the current address in `app_metadata[EMAIL_CHANGE_FROM_KEY]`, for the notice. */
  remember(oldEmail: string): Promise<Outcome>;
  /** `sendLoggedEmail` (the default). Injected in tests. */
  send?: LoggedEmailSender;
}

export type StartEmailChangeResult =
  { ok: true; newEmail: string } | { ok: false; error: string; field?: "email" | "password" };

/** GoTrue's token hash (`crypto.GenerateTokenHash`): SHA-224 of the address and the code, in hex. */
export function emailChangeTokenHash(email: string, code: string): string {
  return createHash("sha224")
    .update(email + code)
    .digest("hex");
}

function log(step: string, error: unknown): void {
  // Never the address, the token or the code, and never an error's message.
  const { code, status, kind, name } = (error ?? {}) as AuthFailure & {
    kind?: string;
    name?: string;
  };
  console.error(`[email-change] ${step} failed`, { name, kind, status, code });
}

function defaultSender(): LoggedEmailSender {
  return (email, options) => sendLoggedEmail(email, undefined, options);
}

/** One token from `generateLink`: the hash for the link, or null (logged). */
async function makeToken(
  type: "email_change_current" | "email_change_new",
  account: EmailChangeAccount,
  newEmail: string,
  deps: StartEmailChangeDeps,
): Promise<string | null> {
  const generated = await deps.generateLink({ type, email: account.email, newEmail });
  if (generated.error) {
    log(`making the ${type} link`, generated.error);
    return null;
  }
  const hash = generated.data?.properties?.hashed_token;
  const code = generated.data?.properties?.email_otp;
  if (!hash || !code) {
    log(`making the ${type} link`, { code: "no_token" });
    return null;
  }
  return type === "email_change_new" ? emailChangeTokenHash(newEmail, code) : hash;
}

/**
 * The account page's "Change email" (#704): checks, counts, checks the password, then makes both
 * tokens and sends both confirmation emails. Nothing changes until both links are opened.
 */
export async function startEmailChange(
  account: EmailChangeAccount,
  formData: FormData,
  deps: StartEmailChangeDeps,
): Promise<StartEmailChangeResult> {
  if (account.demo) return { ok: false, error: EMAIL_CHANGE_DEMO };
  if (!account.hasPassword) return { ok: false, error: EMAIL_CHANGE_NEEDS_PASSWORD };

  const rawEmail = formData.get("email");
  const parsed = emailSchema.safeParse(typeof rawEmail === "string" ? rawEmail : "");
  if (!parsed.success) return { ok: false, error: EMAIL_CHANGE_ADDRESS_ERROR, field: "email" };
  const newEmail = parsed.data;
  const current = account.email.trim().toLowerCase();
  if (newEmail === current) return { ok: false, error: EMAIL_CHANGE_SAME, field: "email" };

  const password = formData.get("password");
  if (typeof password !== "string" || !password || password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, error: EMAIL_CHANGE_WRONG_PASSWORD, field: "password" };
  }

  // Counted before the password is checked, so the form is no faster way to guess it.
  const limit = await deps.take(current);
  if (!limit.ok) return { ok: false, error: limit.error };

  try {
    const checked = await deps.checkPassword({ email: current, password });
    if (checked.error) {
      return { ok: false, error: EMAIL_CHANGE_WRONG_PASSWORD, field: "password" };
    }
  } catch (error) {
    log("checking the password", error);
    return { ok: false, error: EMAIL_CHANGE_WRONG_PASSWORD, field: "password" };
  }

  try {
    const origin = canonicalSiteOrigin(deps.requestHeaders, deps.env);
    const asked = { ...account, email: current };
    // An address another account has (`email_exists`) is refused in the same words as an outage,
    // so the form says nothing about who else uses LeaRN (ADR 0022 §3).
    const currentHash = await makeToken("email_change_current", asked, newEmail, deps);
    if (!currentHash) return { ok: false, error: EMAIL_CHANGE_NOT_STARTED, field: "email" };
    const newHash = await makeToken("email_change_new", asked, newEmail, deps);
    if (!newHash) return { ok: false, error: EMAIL_CHANGE_NOT_STARTED, field: "email" };

    const remembered = await deps.remember(current);
    if (remembered.error) {
      log("remembering the old address", remembered.error);
      return { ok: false, error: EMAIL_CHANGE_NOT_STARTED, field: "email" };
    }

    const send = deps.send ?? defaultSender();
    const emails = [
      {
        kind: "email_change_current" as const,
        to: current,
        ...renderEmailChangeCurrentEmail(
          authConfirmLink(origin, ACCOUNT_PATH, currentHash, "email_change"),
          newEmail,
        ),
      },
      {
        kind: "email_change_new" as const,
        to: newEmail,
        ...renderEmailChangeNewEmail(
          authConfirmLink(origin, ACCOUNT_PATH, newHash, "email_change"),
        ),
      },
    ];
    for (const email of emails) {
      const result = await send({ ...email, profileId: account.userId });
      if (result.status !== "sent") {
        log(`sending the ${email.kind} email`, {
          kind: result.status === "failed" ? result.errorKind : result.status,
        });
        return { ok: false, error: EMAIL_CHANGE_NOT_SENT };
      }
    }
    return { ok: true, newEmail };
  } catch (error) {
    log("starting the change", error);
    return { ok: false, error: EMAIL_CHANGE_NOT_STARTED, field: "email" };
  }
}

export interface EmailChangedNoticeDeps {
  /** `sendLoggedEmail` (the default). */
  send?: LoggedEmailSender;
  /** Removes `app_metadata[EMAIL_CHANGE_FROM_KEY]`. */
  forget(): Promise<Outcome>;
}

/** The account as GoTrue answers it after the second link: the new address is already in place. */
export interface ChangedAccount {
  id: string;
  email?: string | null;
  app_metadata?: Record<string, unknown> | null;
}

/**
 * Once both links are opened (#704): tells the old address that the sign-in email changed, and
 * what to do if it was not them. `none` when there is no old address to tell.
 */
export async function sendEmailChangedNotice(
  user: ChangedAccount,
  deps: EmailChangedNoticeDeps,
): Promise<"sent" | "none" | "failed"> {
  const stored = user.app_metadata?.[EMAIL_CHANGE_FROM_KEY];
  const oldEmail = emailSchema.safeParse(typeof stored === "string" ? stored : "");
  const newEmail = (user.email ?? "").trim().toLowerCase();
  if (!oldEmail.success || !newEmail || oldEmail.data === newEmail) return "none";
  try {
    const send = deps.send ?? defaultSender();
    const result = await send({
      kind: "email_changed",
      to: oldEmail.data,
      profileId: user.id,
      ...renderEmailChangedEmail(newEmail),
    });
    if (result.status !== "sent") {
      log("sending the email_changed notice", {
        kind: result.status === "failed" ? result.errorKind : result.status,
      });
      return "failed";
    }
    const forgotten = await deps.forget();
    if (forgotten.error) log("forgetting the old address", forgotten.error);
    return "sent";
  } catch (error) {
    log("sending the email_changed notice", error);
    return "failed";
  }
}

export interface CancelEmailChangeDeps {
  /** `public.cancel_my_email_change()`, through the person's own client. */
  cancel(): Promise<Outcome>;
  forget(): Promise<Outcome>;
}

/** "Cancel" on a pending change: both links stop working and the address stays as it is. */
export async function cancelEmailChange(
  demo: boolean,
  deps: CancelEmailChangeDeps,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (demo) return { ok: false, error: EMAIL_CHANGE_DEMO };
  try {
    const cancelled = await deps.cancel();
    if (cancelled.error) {
      log("cancelling the change", cancelled.error);
      return { ok: false, error: EMAIL_CHANGE_NOT_CANCELLED };
    }
    const forgotten = await deps.forget();
    if (forgotten.error) log("forgetting the old address", forgotten.error);
    return { ok: true };
  } catch (error) {
    log("cancelling the change", error);
    return { ok: false, error: EMAIL_CHANGE_NOT_CANCELLED };
  }
}

/** The new address of a change waiting for its links, from `auth.getUser()`, or null. */
export function pendingEmailChange(user: { new_email?: string | null }): string | null {
  return user.new_email ? user.new_email : null;
}

/**
 * Whether the account can sign in with a password: it has an email identity. A Google-only
 * account (#710) has none. Unknown counts as yes, because the password check still guards.
 */
export function hasPasswordSignIn(user: {
  identities?: readonly { provider?: string | null }[] | null;
}): boolean {
  if (!user.identities) return true;
  return user.identities.some((identity) => identity.provider === "email");
}
