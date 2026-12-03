"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { ACCOUNT_PATH } from "@/lib/auth/accountPaths";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import {
  canDisconnectGoogle,
  GOOGLE_CALLBACK_PATH,
  GOOGLE_INTENT_COOKIE,
  GOOGLE_INTENT_MAX_AGE_SECONDS,
  googleSignInEnabled,
  readGoogleIntent,
  sealGoogleIntent,
  type GoogleIntent,
} from "@/lib/auth/googleSignIn";
import { DEFAULT_AFTER_SIGN_IN } from "@/lib/auth/nextPath";
import { readViewer } from "@/lib/classes/viewer";
import { siteOrigin } from "@/lib/http/siteOrigin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** What the Connected accounts controls show after a press. */
export type ConnectedAccountsState =
  { status: "idle" } | { status: "done" } | { status: "error"; error: string };

const GOOGLE_UNAVAILABLE = "Google sign-in is not available just now. Try again in a moment.";
const DEMO_PASSWORD_ONLY = "The demo account signs in with its password only.";
const LAST_WAY_IN =
  "Google is the only way into this account. Choose a password first, then disconnect Google.";
const DISCONNECT_FAILED = "Google could not be disconnected just now. Try again in a moment.";

/** Google's account chooser every time, so a shared computer never signs in the wrong person. */
const QUERY_PARAMS = { prompt: "select_account" } as const;

function isDemo(email: string): boolean {
  const demo = readDemoAccount();
  return demo !== null && email.trim().toLowerCase() === demo.email;
}

/**
 * Where Google returns to. The origin this request came from, not `canonicalSiteOrigin`: the PKCE
 * verifier cookie is set on this host, so the callback must land on this host too. A Server
 * Function only runs when its Origin matches the host (Next refuses the rest), and Supabase only
 * returns to an address its redirect allow list names.
 */
async function callbackUrl(): Promise<string> {
  return new URL(GOOGLE_CALLBACK_PATH, siteOrigin(await headers())).toString();
}

/**
 * Seals the intent into an http-only cookie the callback reads once. Without a server secret
 * nothing is set, and the callback falls back to the person's own home.
 */
async function carryIntent(intent: GoogleIntent): Promise<void> {
  let sealed: string;
  try {
    sealed = sealGoogleIntent(intent, process.env.SUPABASE_SECRET_KEY ?? "");
  } catch {
    console.error("[google] no server secret to seal the intent with");
    return;
  }
  (await cookies()).set(GOOGLE_INTENT_COOKIE, sealed, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/auth",
    maxAge: GOOGLE_INTENT_MAX_AGE_SECONDS,
  });
}

function signInAgain(next: string): string {
  return next === DEFAULT_AFTER_SIGN_IN
    ? "/sign-in?error=google"
    : `/sign-in?error=google&next=${encodeURIComponent(next)}`;
}

/**
 * Continue with Google (#710), on sign-in, sign-up, a class invite and a workspace invitation.
 * The form posts what the person was doing (a role, a class code, where to go next); every field
 * is checked here and again when the callback reads it back. The trip is PKCE: the verifier stays
 * in this browser's cookie, so a code is useless anywhere else.
 */
export async function continueWithGoogle(formData: FormData): Promise<void> {
  if (!googleSignInEnabled()) redirect("/sign-in");
  const intent = readGoogleIntent(formData);
  await carryIntent(intent);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: await callbackUrl(), queryParams: QUERY_PARAMS },
  });
  if (error || !data?.url) {
    const { status, code } = (error ?? {}) as { status?: number; code?: string };
    console.error("[google] starting the sign-in failed", { status, code });
    redirect(signInAgain(intent.next));
  }
  redirect(data.url);
}

/**
 * Connect Google, from Sign-in and security. Supabase's manual linking must be on. The account is
 * the signed-in one; Google's address need not match it. Never for the demo account.
 */
export async function connectGoogle(): Promise<ConnectedAccountsState> {
  if (!googleSignInEnabled()) return { status: "error", error: GOOGLE_UNAVAILABLE };
  const viewer = await readViewer();
  if (viewer.status === "signed_out") redirect(`/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  if (isDemo(viewer.email)) return { status: "error", error: DEMO_PASSWORD_ONLY };

  await carryIntent({ role: null, code: null, next: `${ACCOUNT_PATH}#connected-accounts` });
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.linkIdentity({
    provider: "google",
    options: { redirectTo: await callbackUrl(), queryParams: QUERY_PARAMS },
  });
  if (error || !data?.url) {
    const { status, code } = (error ?? {}) as { status?: number; code?: string };
    console.error("[google] starting the link failed", { status, code });
    return { status: "error", error: GOOGLE_UNAVAILABLE };
  }
  redirect(data.url);
}

/**
 * Disconnect Google, only while an email and password identity still signs the account in, and
 * never for the demo account. The identities are the signed-in account's own, read on the server.
 */
export async function disconnectGoogle(): Promise<ConnectedAccountsState> {
  if (!googleSignInEnabled()) return { status: "error", error: GOOGLE_UNAVAILABLE };
  const viewer = await readViewer();
  if (viewer.status === "signed_out") redirect(`/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  if (isDemo(viewer.email)) return { status: "error", error: DEMO_PASSWORD_ONLY };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUserIdentities();
  if (error || !data) return { status: "error", error: DISCONNECT_FAILED };
  if (!canDisconnectGoogle(data.identities, false)) return { status: "error", error: LAST_WAY_IN };

  const google = data.identities.find((identity) => identity.provider === "google");
  if (!google) return { status: "error", error: LAST_WAY_IN };
  const unlinked = await supabase.auth.unlinkIdentity(google);
  if (unlinked.error) {
    const { status, code } = unlinked.error as { status?: number; code?: string };
    console.error("[google] disconnecting failed", { status, code });
    return { status: "error", error: DISCONNECT_FAILED };
  }
  revalidatePath(ACCOUNT_PATH);
  return { status: "done" };
}
