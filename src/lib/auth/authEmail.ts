import { sendLoggedEmail, type EmailKind, type LoggedEmailSender } from "@/lib/email/send";
import { renderClassInviteEmail } from "@/lib/email/templates/classInvite";
import { renderSignInEmail } from "@/lib/email/templates/magicLink";
import { renderResetPasswordEmail } from "@/lib/email/templates/passwordReset";
import type { RenderedEmail } from "@/lib/email/layout";
import {
  canonicalSiteOrigin,
  type DeploymentEnv,
  type RequestHeaders,
} from "@/lib/http/siteOrigin";
import { choosePasswordPath, PASSWORD_PATH } from "./accountPaths";
import { safeNextPath } from "./nextPath";

/**
 * Every auth email from the app mailer (#686, ADR 0021 §2): the sign-in link and code, the
 * password reset and the class invite. Supabase Auth sends none of them any more.
 *
 * The pattern is `sendWelcomeEmail`'s: the service role's `auth.admin.generateLink` makes the
 * token and sends nothing; this module builds `/auth/confirm?next&token_hash&type=email` on the
 * canonical origin (never a request header) and sends it, with the one-time code from the same
 * call, through `sendLoggedEmail`.
 *
 * Which token:
 *
 * - **Sign-in and reset: `recovery`.** GoTrue answers `user_not_found` for an address with no
 *   account and makes nothing, which is exactly `shouldCreateUser: false`. A `magiclink` would make
 *   an account for an unknown address. The token is the kind GoTrue's own magic link carries, so
 *   both `/auth/confirm` (`verifyOtp({ token_hash, type: "email" })`) and the code form
 *   (`verifyOtp({ email, token, type: "email" })`) take it unchanged.
 * - **Class invite: `magiclink`**, for the account the invite has just made or found.
 *
 * Every outcome is an answer, never an exception, and the caller shows the person the same thing
 * whatever it is (#139). The log gets a step, a status and a code at most: never the address, the
 * token or the code.
 */

interface AuthFailure {
  code?: string;
  status?: number;
}

export interface AuthEmailDeps {
  /** The request that asked; only for the origin, which is the canonical one regardless. */
  requestHeaders: RequestHeaders;
  /** For tests; defaults to the deployment's own variables. */
  env?: DeploymentEnv;
  /** The service role's `auth.admin.generateLink`. Sends nothing. */
  generateLink(params: { type: "magiclink" | "recovery"; email: string }): Promise<{
    data: {
      properties?: { hashed_token?: string | null; email_otp?: string | null } | null;
      user?: { id?: string | null } | null;
    } | null;
    error: AuthFailure | null;
  }>;
  /** `sendLoggedEmail` (the default). Injected in tests. */
  send?: LoggedEmailSender;
}

/**
 * - `sent`: the mailer took it.
 * - `no_account`: GoTrue has no account for the address; nothing was made or sent.
 * - `suppressed`: the address is on the do-not-send list.
 * - `failed`: anything else; logged.
 */
export type AuthEmailOutcome = "sent" | "no_account" | "suppressed" | "failed";

/**
 * `/auth/confirm` on `origin`, with a `next` that `safeNextPath` lets through. `type` is `email`
 * for a sign-in token and `email_change` for an address change's (#704).
 */
export function authConfirmLink(
  origin: string,
  next: string,
  tokenHash: string,
  type: "email" | "email_change" = "email",
): string {
  const url = new URL("/auth/confirm", origin);
  url.searchParams.set("next", safeNextPath(next));
  url.searchParams.set("token_hash", tokenHash);
  url.searchParams.set("type", type);
  return url.toString();
}

function log(step: string, error: unknown): void {
  // Never the address, the token or the code, and never an error's message.
  const { code, status, kind, name } = (error ?? {}) as AuthFailure & {
    kind?: string;
    name?: string;
  };
  console.error(`[auth-email] ${step} failed`, { name, kind, status, code });
}

function isNoAccount(error: AuthFailure): boolean {
  return error.code === "user_not_found" || error.status === 404;
}

interface AuthEmailRequest {
  email: string;
  kind: Extract<EmailKind, "sign_in" | "reset" | "class_invite">;
  type: "magiclink" | "recovery";
  next: string;
  render(link: string, code: string): RenderedEmail;
}

async function sendAuthEmail(
  request: AuthEmailRequest,
  deps: AuthEmailDeps,
): Promise<AuthEmailOutcome> {
  try {
    const origin = canonicalSiteOrigin(deps.requestHeaders, deps.env);
    const generated = await deps.generateLink({ type: request.type, email: request.email });
    if (generated.error) {
      log(`making the ${request.kind} link`, generated.error);
      return isNoAccount(generated.error) ? "no_account" : "failed";
    }
    const tokenHash = generated.data?.properties?.hashed_token;
    const code = generated.data?.properties?.email_otp;
    if (!tokenHash || !code) {
      log(`making the ${request.kind} link`, { code: "no_token" });
      return "failed";
    }

    const rendered = request.render(authConfirmLink(origin, request.next, tokenHash), code);
    const send: LoggedEmailSender =
      deps.send ?? ((email, options) => sendLoggedEmail(email, undefined, options));
    const result = await send(
      {
        kind: request.kind,
        to: request.email,
        profileId: generated.data?.user?.id ?? null,
        ...rendered,
      },
      // The way in: sent even when the email log is down (#686).
      { requireLog: false },
    );
    if (result.status === "sent") return "sent";
    log(`sending the ${request.kind} email`, {
      kind: result.status === "failed" ? result.errorKind : result.status,
    });
    return result.status === "suppressed" ? "suppressed" : "failed";
  } catch (error) {
    log(`sending the ${request.kind} email`, error);
    return "failed";
  }
}

/** The reset lands on choosing a password, then `next`; a `next` already there is kept. */
function resetNext(next: string): string {
  const safe = safeNextPath(next);
  return new URL(safe, "https://learn.invalid").pathname === PASSWORD_PATH
    ? safe
    : choosePasswordPath(safe);
}

/**
 * The sign-in page's emailed link (`sign_in`) or its "Forgot your password?" (`reset`), for an
 * address that already has an account; an address with none gets nothing (`no_account`). The
 * caller has counted the request against every limit first and answers the same either way.
 */
export function sendSignInEmail(
  input: { email: string; next: string; purpose: "sign_in" | "reset" },
  deps: AuthEmailDeps,
): Promise<AuthEmailOutcome> {
  const reset = input.purpose === "reset";
  return sendAuthEmail(
    {
      email: input.email,
      kind: reset ? "reset" : "sign_in",
      type: "recovery",
      next: reset ? resetNext(input.next) : input.next,
      render: reset ? renderResetPasswordEmail : renderSignInEmail,
    },
    deps,
  );
}

/** The class invite's email (#205), for the account `sendInviteLink` has just made or found. */
export function sendClassInviteEmail(
  input: { email: string; next: string },
  deps: AuthEmailDeps,
): Promise<AuthEmailOutcome> {
  return sendAuthEmail(
    {
      email: input.email,
      kind: "class_invite",
      type: "magiclink",
      next: input.next,
      render: renderClassInviteEmail,
    },
    deps,
  );
}
