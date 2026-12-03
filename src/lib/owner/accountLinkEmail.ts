import { choosePasswordPath } from "@/lib/auth/accountPaths";
import { DEFAULT_AFTER_SIGN_IN } from "@/lib/auth/nextPath";
import { STUDENT_HOME } from "@/lib/classes/classes";
import { sendLoggedEmail, type LoggedEmailSender } from "@/lib/email/send";
import {
  renderOwnerAccountLinkEmail,
  type AccountLinkKind,
} from "@/lib/email/templates/ownerAccountLink";
import {
  canonicalSiteOrigin,
  type DeploymentEnv,
  type RequestHeaders,
} from "@/lib/http/siteOrigin";

export type { AccountLinkKind } from "@/lib/email/templates/ownerAccountLink";

interface AuthFailure {
  code?: string;
  status?: number;
}

/** What `sendOwnerAccountLink` needs, injected so it can be tested. */
export interface AccountLinkDeps {
  /** The owner's request; only its origin is used, and only off production. */
  requestHeaders: RequestHeaders;
  /** For tests; defaults to the deployment's own variables. */
  env?: DeploymentEnv;
  /**
   * The service role's `auth.admin.generateLink`. It makes the link's token and sends nothing;
   * the token never leaves this module except inside the email.
   */
  generateLink(params: { type: "magiclink"; email: string }): Promise<{
    data: {
      properties?: { hashed_token?: string | null } | null;
      user?: { id?: string | null } | null;
    } | null;
    error: AuthFailure | null;
  }>;
  /** `sendLoggedEmail` (the default). Injected in tests. */
  send?: LoggedEmailSender;
  /** For tests; defaults to a random UUID. */
  nonce?: () => string;
}

export interface AccountLinkPerson {
  profileId: string;
  email: string;
  role: "instructor" | "admin" | "student" | null;
}

/** `sent`, `suppressed` (the address is on the do-not-send list) or `failed`. */
export type AccountLinkResult = "sent" | "suppressed" | "failed";

/** Where signing in lands each role. */
function home(role: AccountLinkPerson["role"]): string {
  return role === "student" ? STUDENT_HOME : DEFAULT_AFTER_SIGN_IN;
}

/**
 * The link: `/auth/confirm` on the canonical origin with the admin API's token hash and
 * `type=email`, which renders the Continue button (#305). A sign-in link goes on to their home; a
 * reset goes to the password page first, then home.
 *
 * The reset uses a sign-in (magic link) token, as the sign-in page's "Forgot your password?" does,
 * because `/auth/confirm` verifies `type=email` only; it becomes a `recovery` token when the
 * one-sender work (#686) teaches that page the type.
 */
export function accountLink(
  origin: string,
  kind: AccountLinkKind,
  role: AccountLinkPerson["role"],
  tokenHash: string,
): string {
  const url = new URL("/auth/confirm", origin);
  url.searchParams.set("next", kind === "reset" ? choosePasswordPath(home(role)) : home(role));
  url.searchParams.set("token_hash", tokenHash);
  url.searchParams.set("type", "email");
  return url.toString();
}

function log(step: string, error: unknown): void {
  // Never the address or the token, and never an error's message, which could carry either.
  const { code, status, kind, name } = (error ?? {}) as AuthFailure & {
    kind?: string;
    name?: string;
  };
  console.error(`[owner] ${step} failed`, { name, kind, status, code });
}

/**
 * Emails a person a sign-in link or a password reset, from their row on the People page (#688).
 * Through `sendLoggedEmail` as kind `sign_in` or `reset`, with the owner as `causedBy`, so it is
 * in the email log and an address on the do-not-send list gets nothing.
 *
 * The link is only made for the account on the row: if `generateLink` names another account for
 * the address, nothing is sent. Never throws: any failure is logged without the address and
 * answered `failed`.
 */
export async function sendOwnerAccountLink(
  kind: AccountLinkKind,
  person: AccountLinkPerson,
  ownerId: string,
  deps: AccountLinkDeps,
): Promise<AccountLinkResult> {
  try {
    const origin = canonicalSiteOrigin(deps.requestHeaders, deps.env);
    const generated = await deps.generateLink({ type: "magiclink", email: person.email });
    if (generated.error) {
      log("making the link", generated.error);
      return "failed";
    }
    const tokenHash = generated.data?.properties?.hashed_token;
    const userId = generated.data?.user?.id;
    if (!tokenHash || userId !== person.profileId) {
      log("making the link", { code: tokenHash ? "other_account" : "no_token" });
      return "failed";
    }

    const email = renderOwnerAccountLinkEmail(
      kind,
      accountLink(origin, kind, person.role, tokenHash),
    );
    const nonce = deps.nonce?.() ?? crypto.randomUUID();
    const result = await (deps.send ?? sendLoggedEmail)({
      kind,
      to: person.email,
      profileId: person.profileId,
      causedBy: ownerId,
      ...email,
      // From what it is about, never the address. Fresh each time, so a second press is not a repeat.
      idempotencyKey: `owner_${kind}:${person.profileId}:${nonce}`,
    });
    if (result.status === "sent" || result.status === "suppressed") return result.status;
    // A sign-in link always sends (EMAIL_KIND_POLICY), so it is never opted out of; if it were,
    // nothing went, as with a suppressed address.
    if (result.status === "skipped") return "suppressed";
    log("sending the link", { kind: result.errorKind });
    return "failed";
  } catch (error) {
    log("sending the link", error);
    return "failed";
  }
}
