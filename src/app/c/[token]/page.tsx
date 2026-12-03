import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { continueWithGoogle } from "@/app/auth/google/actions";
import { GoogleSignIn } from "@/components/auth/GoogleSignIn";
import { InvitePanel } from "@/components/classes/InvitePanel";
import { InviteUnavailable } from "@/components/classes/InviteUnavailable";
import { ALREADY_INSTRUCTOR, JoinClassButton } from "@/components/classes/JoinClassButton";
import { FocusHeading } from "@/components/status/FocusHeading";
import { clientIp } from "@/lib/auth/signInRateLimit";
import { clipInviteToken, invitePath, STUDENT_HOME } from "@/lib/classes/classes";
import { readViewer } from "@/lib/classes/viewer";
import { myClasses, resolveClassInvite } from "@/lib/supabase/classInvites";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { verifySignInCode } from "@/app/sign-in/actions";
import { joinInvitedClass, requestInviteLink, signUpWithPassword } from "./actions";
import { AuthFrame, AUTH_HEADING } from "@/components/auth/AuthFrame";
import { Notice } from "@/components/ui/Notice";
import { textLinkClasses } from "@/components/ui/TextLink";

export const metadata: Metadata = {
  title: "Join a class",
  // The token is the whole secret: no Referer carries it off the page, and nothing indexes it.
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

const linkClass = textLinkClasses();

function Shell({ children }: { children: ReactNode }) {
  return <AuthFrame>{children}</AuthFrame>;
}

const LIMITED =
  "Too many invite links tried from this network. Wait a few minutes, then open the link again.";
const UNAVAILABLE = "Joining is not working just now. Reload the page in a moment.";
/** Says nothing about the token: a limited or failed lookup never learned whether it was good. */
const PAUSED_HEADING = "This invite link cannot be opened just now";

/**
 * A class invite link, `/c/<token>` (#205). The token is resolved on the server, counting a wrong
 * one against the caller's address; an unknown, rotated and malformed token all render the same
 * page. Then it depends on who is looking: a visitor joins with an email address and a password
 * (or an emailed link, if they would rather), a student or an account
 * with no role gets one tap to join, and an instructor is told they already are one.
 */
export default async function ClassInvitePage({ params }: PageProps<"/c/[token]">) {
  const { token } = await params;
  const invite = await resolveClassInvite(
    createSupabaseServiceClient(),
    token,
    clientIp(await headers()),
  );

  if (invite.status !== "open") {
    return (
      <Shell>
        {invite.status === "invalid" ? (
          <InviteUnavailable />
        ) : (
          // #267: every page someone lands on from a link opens on a focused heading, in a region
          // named by it, as `InviteUnavailable` does.
          <section aria-labelledby="invite-paused-heading">
            <FocusHeading id="invite-paused-heading" className={`${AUTH_HEADING} outline-none`}>
              {PAUSED_HEADING}
            </FocusHeading>
            <Notice role="alert" live={false}>
              {invite.status === "rate_limited" ? LIMITED : UNAVAILABLE}
            </Notice>
          </section>
        )}
      </Shell>
    );
  }

  const viewer = await readViewer();
  if (viewer.status === "signed_out") {
    return (
      <Shell>
        <InvitePanel
          signUpAction={signUpWithPassword.bind(null, token)}
          linkAction={requestInviteLink.bind(null, token)}
          classTitle={invite.className}
          codeAction={verifySignInCode}
          // Back here signed in: a new account is already in the class, and an existing one
          // gets the one-tap join, exactly as the emailed link does for each.
          codeNext={invitePath(clipInviteToken(token))}
        />
        {/* #710: back here signed in, then the one-tap join below, as for any other account. */}
        <GoogleSignIn
          action={continueWithGoogle}
          next={invitePath(clipInviteToken(token))}
          placement="below"
        />
      </Shell>
    );
  }

  if (viewer.role === "instructor" || viewer.role === "admin") {
    return (
      <Shell>
        <h1 className={AUTH_HEADING}>{invite.className}</h1>
        <p className="mb-6 text-ink-1">{ALREADY_INSTRUCTOR}</p>
        <Link href="/author" className={linkClass}>
          Go to your quizzes
        </Link>
      </Shell>
    );
  }

  const joined = (await myClasses(viewer.supabase)) ?? [];
  if (joined.some((entry) => entry.id === invite.classId)) {
    return (
      <Shell>
        <h1 className={AUTH_HEADING}>{invite.className}</h1>
        <p className="mb-6 text-ink-1">You are in this class.</p>
        <Link href={STUDENT_HOME} className={linkClass}>
          Go to your classes
        </Link>
      </Shell>
    );
  }

  return (
    <Shell>
      <JoinClassButton
        action={joinInvitedClass.bind(null, token)}
        classTitle={invite.className}
        email={viewer.email}
      />
    </Shell>
  );
}
