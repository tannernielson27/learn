import { cache } from "react";
import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { createOwnerStore } from "@/lib/supabase/owner";
import { OWNER_SIGN_IN_AGAIN_PATH } from "./paths";
import { isRecentSignIn } from "./recentSignIn";

/** The verified token's claims, as `getClaims` gives them. */
export type OwnerClaims = {
  sub?: unknown;
  email?: unknown;
  amr?: unknown;
  [claim: string]: unknown;
};

export interface OwnerSession {
  /** The verified token's `sub`. */
  userId: string;
  email: string;
  claims: OwnerClaims;
}

/** What the gate reads, injected so it can be tested. */
export interface OwnerGateDeps {
  /** `supabase.auth.getClaims()` on the cookie client: the verified token, or null. */
  readClaims(): Promise<OwnerClaims | null>;
  /** `is_platform_owner` with the service role. */
  isOwner(profileId: string): Promise<boolean>;
}

function log(step: string, error: unknown): void {
  const { code } = (error ?? {}) as { code?: string };
  console.error(`[owner] ${step} failed`, {
    code,
    error: error instanceof Error ? error.name : undefined,
  });
}

/**
 * Who is asking, when they are a platform owner (ADR 0021 §1); null for anyone else, a visitor
 * included. Server-side only: the token is verified (`getClaims`) and the id it names is checked
 * against `private.platform_owners` through the service role. Never throws: a check that cannot
 * be made is no owner.
 */
export async function checkOwner(deps: OwnerGateDeps): Promise<OwnerSession | null> {
  try {
    const claims = await deps.readClaims();
    const userId = typeof claims?.sub === "string" ? claims.sub : null;
    if (!claims || !userId) return null;
    if (!(await deps.isOwner(userId))) return null;
    return { userId, email: typeof claims.email === "string" ? claims.email : "", claims };
  } catch (error) {
    // Next's own signals (a request-time API during prerendering) are not failures to swallow.
    unstable_rethrow(error);
    log("checking the owner", error);
    return null;
  }
}

function defaultDeps(): OwnerGateDeps {
  return {
    async readClaims() {
      const supabase = await createSupabaseServerClient();
      const { data } = await supabase.auth.getClaims();
      return (data?.claims as OwnerClaims | undefined) ?? null;
    },
    isOwner: (profileId) =>
      createOwnerStore(createSupabaseServiceClient()).isPlatformOwner(profileId),
  };
}

/**
 * The check for this request, once: a layout and its page render at the same time and each asks,
 * and React's `cache` keeps one answer for the render. Outside a render (a Server Function) every
 * call checks afresh.
 */
const ownerForRequest = cache(() => checkOwner(defaultDeps()));

/**
 * The gate for every /owner layout, page and Server Function. Anyone who is not a platform owner,
 * signed in or not, gets the app's ordinary not-found page: nothing says the page exists.
 *
 * A layout does not stop the page under it from rendering, so each page calls this too.
 */
export async function requireOwner(deps?: OwnerGateDeps): Promise<OwnerSession> {
  const owner = deps ? await checkOwner(deps) : await ownerForRequest();
  if (!owner) notFound();
  return owner;
}

/**
 * For every owner action (ADR 0021 §5): a platform owner who signed in within the last 15 minutes.
 * An older session is sent to `/owner/sign-in-again`, which says why and goes on to sign-in with
 * `next` set to the People page. Reading a page needs only `requireOwner`.
 */
export async function requireRecentOwner(
  deps?: OwnerGateDeps,
  now: number = Date.now(),
): Promise<OwnerSession> {
  const owner = await requireOwner(deps);
  if (!isRecentSignIn(owner.claims, now)) redirect(OWNER_SIGN_IN_AGAIN_PATH);
  return owner;
}

/**
 * Whether to show the People link in the teacher's menu: the same check, answered false on any
 * doubt. `userId` is the already-verified viewer's.
 */
export const isPlatformOwnerViewer = cache(async (userId: string): Promise<boolean> => {
  try {
    return await createOwnerStore(createSupabaseServiceClient()).isPlatformOwner(userId);
  } catch (error) {
    // Only the service role is called here: no request-time API, so nothing of Next's to rethrow.
    log("checking the owner for the menu", error);
    return false;
  }
});
