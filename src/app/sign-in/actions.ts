"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import type { DemoSignInState } from "@/components/auth/DemoSignIn";
import type { EmailCodeState } from "@/components/auth/EmailCodeForm";
import type { PasswordSignInState } from "@/components/auth/PasswordSignInForm";
import type { SignInState } from "@/components/auth/SignInForm";
import { sendSignInEmail } from "@/lib/auth/authEmail";
import { readDemoAccount, signInToDemo } from "@/lib/auth/demoAccount";
import type { ConfirmEmailState } from "@/components/auth/ConfirmEmailBanner";
import { verifyEmailCode } from "@/lib/auth/emailCode";
import {
  afterConfirming,
  endEarlierAccess,
  isEmailUnconfirmed,
  markEmailConfirmed,
} from "@/lib/auth/emailConfirmation";
import { signInWithPassword } from "@/lib/auth/password";
import { takeSignInPassword } from "@/lib/auth/passwordLimit";
import { takeSignInCode } from "@/lib/auth/signInCodeLimit";
import { parseSignInForm, SIGN_IN_EMAIL_ERROR } from "@/lib/auth/signInForm";
import {
  signInAddressCeilingRefusals,
  takeSignInAddress,
  takeSignInAttempt,
} from "@/lib/auth/signInRateLimit";
import { sendWelcomeEmail, welcomeRoleFor } from "@/lib/auth/welcomeEmail";
import { takeWelcomeEmail } from "@/lib/auth/welcomeLimit";
import { alertCeilingRefusal } from "@/lib/observability/ceilingAlert";
import { confirmedDeps, earlierAccessDeps, signedInUserId } from "@/lib/supabase/emailConfirmed";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { signedInTarget } from "@/lib/supabase/signedInHome";

/** The single answer to every request that was accepted — and to every one quietly refused. */
function sent(email: string): SignInState {
  return { status: "sent", email };
}

/**
 * The emailed link and "Forgot your password?" (#686): counted, then answered, then — after the
 * answer — a token from the admin API and the app's own email. The link returns to /auth/confirm on
 * the canonical origin, never one the request names, so a forged Host header cannot redirect it.
 *
 * Once the form has been read and the caller counted, every path out of this function is the
 * same `sent` result, and that is the whole design (#139). A link really sent, an address whose
 * budget or ceiling is spent, an address with no account, a Supabase outage, a mailer outage: the
 * caller cannot tell any of them from any other. The rule is blunt on purpose — *no* answer from
 * Supabase or the mailer is ever shown — because a rule that shows some answers has to decide
 * which, and that decision is the account-existence oracle. Since #686 the work happens in
 * `after()`, once the answer has gone back, so not even the time it takes can say which it was.
 *
 * The cost, stated plainly: a genuine outage now looks to the person like a link that is on its
 * way. It is visible only in the log `sendSignInEmail` writes, which fires on every failure with a
 * status and a code and never the address.
 */
async function emailSignIn(formData: FormData, purpose: "sign_in" | "reset"): Promise<SignInState> {
  const parsed = parseSignInForm(formData);
  if (!parsed.ok) return { status: "error", error: parsed.error };

  // Counted here, where the request is about to reach Supabase; an address that never gets past
  // the form spends nothing. A reset spends the same budget as a link: it is one.
  const requestHeaders = await headers();
  const limit = await takeSignInAttempt(requestHeaders, "email");
  if (!limit.ok) return { status: "error", error: limit.error };

  // Then the recipient's two counters. After the per-IP limit on purpose: a request already
  // refused above never reaches Supabase, so it must not spend anything of the recipient's
  // either. Every refusal is silent, including the shared store failing to answer, which the
  // limiter has already logged — see `takeSignInAddress`.
  const decision = await takeSignInAddress(requestHeaders, parsed.email);
  if (decision !== "send") {
    // The ceiling refusing means one address is being asked for from several callers at once,
    // which is what a lockout campaign looks like and what an operator needs to be able to see.
    // A running total says that much and no more; the address stays out, because who is being
    // targeted is exactly what must not leak. A caller merely repeating itself is the ordinary
    // case and is not worth a line.
    if (decision === "over-address-ceiling") {
      console.warn("[sign-in] an address reached the deployment-wide ceiling", {
        ceilingRefusals: signInAddressCeilingRefusals(),
      });
      // And to Sentry, so a sustained lockout pages someone (#159). Throttled, after the
      // response, and given only which ceiling it was: see `alertCeilingRefusal`.
      alertCeilingRefusal("link");
    }
    return sent(parsed.email);
  }

  // Sign-up is not self-serve from this form: `sendSignInEmail` asks for a recovery token, which
  // GoTrue refuses for an address with no account and makes nothing (#139's
  // `shouldCreateUser: false`). Nothing it answers changes what the caller sees.
  const input = { email: parsed.email, next: parsed.next, purpose };
  after(() =>
    sendSignInEmail(input, {
      requestHeaders,
      // Made inside the call, so a missing secret key is a logged failure, not a thrown one.
      generateLink: (params) => createSupabaseServiceClient().auth.admin.generateLink(params),
    }),
  );
  return sent(parsed.email);
}

/** Emails a sign-in link and code (#686); see `emailSignIn`. */
export async function requestSignInLink(
  _previous: SignInState,
  formData: FormData,
): Promise<SignInState> {
  return emailSignIn(formData, "sign_in");
}

/**
 * "Forgot your password?" (#686): emails a link and code that sign in and land on choosing a new
 * password. Counted and answered exactly as the emailed link is; see `emailSignIn`.
 */
export async function requestPasswordReset(
  _previous: SignInState,
  formData: FormData,
): Promise<SignInState> {
  return emailSignIn(formData, "reset");
}

/**
 * Signs in with an email address and a password, then follows the safe `next`. Counted per caller
 * and per address before Supabase is asked; see `signInWithPassword` for why every refusal reads
 * the same.
 */
export async function signInWithEmailPassword(
  _previous: PasswordSignInState,
  formData: FormData,
): Promise<PasswordSignInState> {
  const requestHeaders = await headers();
  const supabase = await createSupabaseServerClient();
  const result = await signInWithPassword(formData, {
    take: (email) => takeSignInPassword(requestHeaders, email),
    signIn: (credentials) => supabase.auth.signInWithPassword(credentials),
  });
  if (!result.ok) {
    const field = result.error === SIGN_IN_EMAIL_ERROR ? "email" : "password";
    return { status: "error", error: result.error, field };
  }
  // #363: with nowhere asked for, their own home rather than authoring and a bounce.
  const target = await signedInTarget(supabase, result.next);
  // Outside any try, because redirect() works by throwing.
  redirect(target);
}

/**
 * Signs in to the shared demo account with its server-only password, then follows the safe
 * `next`. Refuses when the demo is not configured, even if the button was forged.
 */
export async function signInAsDemo(
  _previous: DemoSignInState,
  formData: FormData,
): Promise<DemoSignInState> {
  // Before the demo account is even read: a deployment with the demo turned off should not
  // answer a scripted post any differently from one with it turned on.
  const limit = await takeSignInAttempt(await headers(), "demo");
  if (!limit.ok) return { status: "error", error: limit.error };

  const supabase = await createSupabaseServerClient();
  const result = await signInToDemo(readDemoAccount(), formData.get("next"), (credentials) =>
    supabase.auth.signInWithPassword(credentials),
  );
  if (!result.ok) return { status: "error", error: result.error };
  redirect(await signedInTarget(supabase, result.next));
}

/**
 * Signs in with the one-time code from the sign-in email (#306), on the device the code is typed
 * on. Shared by the sign-in page and the class invite page. Counted per caller and per address
 * before Supabase is asked; see `verifyEmailCode` for why every refusal reads the same.
 */
export async function verifySignInCode(
  _previous: EmailCodeState,
  formData: FormData,
): Promise<EmailCodeState> {
  const requestHeaders = await headers();
  const supabase = await createSupabaseServerClient();
  // Read before the code replaces it: who this browser was signed in as, if anyone.
  const before = await signedInUserId(supabase);
  const result = await verifyEmailCode(formData, {
    take: (email) => takeSignInCode(requestHeaders, email),
    verify: (params) => supabase.auth.verifyOtp(params),
  });
  if (!result.ok) return { status: "error", error: result.error };
  // The code came from their inbox, which is the proof the address is theirs.
  const confirmed = await markEmailConfirmed(confirmedDeps(supabase));
  // Confirmed from a browser that was not signed in to the account: whoever made it is shut out.
  await endEarlierAccess(confirmed, before, earlierAccessDeps(supabase));
  // Outside any try, because redirect() works by throwing.
  redirect(afterConfirming(confirmed, before, await signedInTarget(supabase, result.next)));
}

/**
 * Sends the welcome email again (#360), from the banner a not-yet-confirmed account sees.
 * Signed-in only, and to the account's own address only (the verified session's, never anything
 * the request carries), counted like any other emailed link. The answer is always `sent`, as it is
 * for every link (#139): whether the email left is the log's to say.
 */
export async function resendConfirmation(): Promise<ConfirmEmailState> {
  const supabase = await createSupabaseServerClient();
  const claims = (await supabase.auth.getClaims()).data?.claims;
  const email = typeof claims?.email === "string" ? claims.email : null;
  if (!email || !isEmailUnconfirmed(claims)) return { status: "sent" };

  const requestHeaders = await headers();
  const limit = await takeSignInAttempt(requestHeaders, "email");
  if (!limit.ok) return { status: "error", error: limit.error };
  if ((await takeSignInAddress(requestHeaders, email)) !== "send") return { status: "sent" };

  // Which welcome: the account's own role, from its own profile row. A role that cannot be read
  // gets the wording that claims nothing about a class or a workspace.
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", typeof claims?.sub === "string" ? claims.sub : "")
    .maybeSingle();
  const service = createSupabaseServiceClient();
  await sendWelcomeEmail({ email }, welcomeRoleFor(profile?.role ?? null), {
    requestHeaders,
    generateLink: (params) => service.auth.admin.generateLink(params),
    allow: () => takeWelcomeEmail(),
  });
  return { status: "sent" };
}
