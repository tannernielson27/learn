import { DEFAULT_AFTER_SIGN_IN } from "@/lib/auth/nextPath";
import { sendLoggedEmail, type LoggedEmailSender } from "@/lib/email/send";
import { renderOwnerInviteEmail } from "@/lib/email/templates/ownerInvite";
import {
  canonicalSiteOrigin,
  type DeploymentEnv,
  type RequestHeaders,
} from "@/lib/http/siteOrigin";
import type { Destination } from "./addPersonState";

interface AuthFailure {
  code?: string;
  status?: number;
}

/** What `sendOwnerInviteEmail` needs, injected so it can be tested. */
export interface OwnerInviteDeps {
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

export interface OwnerInvitee {
  profileId: string;
  email: string;
  destination: Destination;
}

/**
 * The invitation's link: `/auth/confirm` on the canonical origin, which renders the Continue
 * button (#305), going on to the library. An account the People page made carries
 * `learn_email_unconfirmed`, so confirming it from a browser not signed in to it sends the person
 * to choose a password first (`afterConfirming`), then on to the library.
 */
export function ownerInviteLink(origin: string, tokenHash: string): string {
  const url = new URL("/auth/confirm", origin);
  url.searchParams.set("next", DEFAULT_AFTER_SIGN_IN);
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
 * Emails a person the People page has just added (#687): where they are, and a link that signs
 * them in and asks them to choose a password. Through `sendLoggedEmail` as kind `owner_invite`,
 * with the owner as `causedBy`, so it is in the email log; an address on the do-not-send list gets
 * nothing (answered false).
 *
 * The link is only made for the account the page added: if `generateLink` names another account
 * for the address, nothing is sent.
 *
 * Never throws: any failure is logged without the address and answered false, and the page offers
 * Send again. The account stays where it was put either way.
 */
export async function sendOwnerInviteEmail(
  person: OwnerInvitee,
  ownerId: string,
  deps: OwnerInviteDeps,
): Promise<boolean> {
  try {
    const origin = canonicalSiteOrigin(deps.requestHeaders, deps.env);
    const generated = await deps.generateLink({ type: "magiclink", email: person.email });
    if (generated.error) {
      log("making the invitation link", generated.error);
      return false;
    }
    const tokenHash = generated.data?.properties?.hashed_token;
    const userId = generated.data?.user?.id;
    if (!tokenHash || userId !== person.profileId) {
      log("making the invitation link", { code: tokenHash ? "other_account" : "no_token" });
      return false;
    }

    const email = renderOwnerInviteEmail(person.destination, ownerInviteLink(origin, tokenHash));
    const nonce = deps.nonce?.() ?? crypto.randomUUID();
    const result = await (deps.send ?? sendLoggedEmail)({
      kind: "owner_invite",
      to: person.email,
      profileId: person.profileId,
      causedBy: ownerId,
      ...email,
      // From what it is about, never the address. Fresh each time, so Send again is not a repeat.
      idempotencyKey: `owner_invite:${person.profileId}:${nonce}`,
    });
    if (result.status === "sent") return true;
    log("sending the invitation", {
      kind: result.status === "failed" ? result.errorKind : result.status,
    });
    return false;
  } catch (error) {
    log("sending the invitation", error);
    return false;
  }
}
