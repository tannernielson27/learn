import type { Metadata } from "next";
import Link from "next/link";
import { DemoSignIn } from "@/components/auth/DemoSignIn";
import { GoogleSignIn } from "@/components/auth/GoogleSignIn";
import { Notice } from "@/components/ui/Notice";
import { continueWithGoogle } from "@/app/auth/google/actions";
import { SignInPanel } from "@/components/auth/SignInPanel";
import { FocusHeading } from "@/components/status/FocusHeading";
import { SIGN_UP_PATH } from "@/lib/auth/accountPaths";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { safeNextPath } from "@/lib/auth/nextPath";
import {
  requestPasswordReset,
  requestSignInLink,
  signInAsDemo,
  signInWithEmailPassword,
  verifySignInCode,
} from "./actions";
import { AuthFrame, AUTH_HEADING_ALONE } from "@/components/auth/AuthFrame";
import { SiteFooter } from "@/components/site/SiteFooter";
import { textLinkClasses } from "@/components/ui/TextLink";

export const metadata: Metadata = { title: "Sign in" };

const HEADING = AUTH_HEADING_ALONE;

/** What `/auth/callback` sends back (#710, `callbackFailure`). Any other value says nothing. */
const GOOGLE_ERRORS: Record<string, string> = {
  google: "Signing in with Google did not finish. Try again, or use your email address.",
  "google-no-account":
    "No LeaRN account uses that Google address yet. Create an account with your email address first.",
};

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);
  // `/auth/confirm` sends every failed link here with `error=link` (src/lib/auth/confirm.ts).
  const linkError = params.error === "link";
  const googleError =
    typeof params.error === "string" && Object.hasOwn(GOOGLE_ERRORS, params.error)
      ? GOOGLE_ERRORS[params.error]
      : null;

  return (
    <>
      <AuthFrame>
        {/* #267: a dead link lands on a page that says what to do next, heading first, with the
            form to send a new one right under the reason. */}
        {linkError ? (
          <FocusHeading className={`${HEADING} outline-none`}>Get a new sign-in link</FocusHeading>
        ) : (
          <h1 className={HEADING}>Sign in</h1>
        )}
        {googleError ? (
          <div className="mb-6">
            <Notice role="alert">{googleError}</Notice>
          </div>
        ) : null}
        <GoogleSignIn action={continueWithGoogle} next={next} />
        <SignInPanel
          passwordAction={signInWithEmailPassword}
          linkAction={requestSignInLink}
          resetAction={requestPasswordReset}
          codeAction={verifySignInCode}
          next={next}
          linkError={linkError}
        />
        {/* #361: sign-up is open, so the page that turns a stranger away says where to start. */}
        <p className="mt-6 text-sm text-ink-2">
          New here?{" "}
          <Link href={SIGN_UP_PATH} className={textLinkClasses({ size: "sm" })}>
            Create an account
          </Link>
        </p>
        {readDemoAccount() ? <DemoSignIn action={signInAsDemo} next={next} /> : null}
      </AuthFrame>
      <SiteFooter />
    </>
  );
}
