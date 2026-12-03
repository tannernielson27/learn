import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signOut } from "@/app/author/actions";
import { AuthFrame, AUTH_HEADING, AUTH_SUBLINE } from "@/components/auth/AuthFrame";
import { FinishSignUpForm } from "@/components/auth/FinishSignUpForm";
import { Button } from "@/components/ui/Button";
import { isInviteNext, needsGoogleSignUp } from "@/lib/auth/googleSignIn";
import { DEFAULT_AFTER_SIGN_IN } from "@/lib/auth/nextPath";
import { carriedClassCode, carriedNext, parseSignUpRole } from "@/lib/auth/signUp";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signedInTarget } from "@/lib/supabase/signedInHome";
import { finishGoogleSignUp } from "./actions";

export const metadata: Metadata = {
  title: "Finish creating your account",
  // `next` may carry an invitation's token: no Referer, no index.
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

function googleName(metadata: unknown): string {
  if (typeof metadata !== "object" || metadata === null) return "";
  const fields = metadata as Record<string, unknown>;
  const name = fields.full_name ?? fields.name;
  return typeof name === "string" ? name.trim().slice(0, 80) : "";
}

/**
 * The completion step after Continue with Google (#710). Only an account Google has made that has
 * not accepted the Terms sees it; the proxy sends such an account nowhere else. `?role=`, `?code=`
 * and `?next=` are the intent the callback carried, checked here as `/sign-up` checks its own.
 */
export default async function FinishSignUpPage({ searchParams }: PageProps<"/auth/finish">) {
  const supabase = await createSupabaseServerClient();
  const claims = (await supabase.auth.getClaims()).data?.claims;
  if (typeof claims?.sub !== "string") redirect("/sign-in");
  if (!needsGoogleSignUp(claims)) redirect(await signedInTarget(supabase, DEFAULT_AFTER_SIGN_IN));

  const params = await searchParams;
  const next = carriedNext(params.next);
  const classCode = carriedClassCode(params.code);
  const invite = next !== null && isInviteNext(next);
  const initialRole = parseSignUpRole(params.role) ?? (classCode ? "student" : null);
  const email = typeof claims.email === "string" ? claims.email : null;

  return (
    <AuthFrame>
      <h1 className={AUTH_HEADING}>Finish creating your account</h1>
      <p className={AUTH_SUBLINE}>
        {email ? `Signed in with Google as ${email}.` : "Signed in with Google."}
      </p>
      <FinishSignUpForm
        action={finishGoogleSignUp}
        defaultName={googleName(claims.user_metadata)}
        initialRole={initialRole}
        classCode={classCode}
        next={next}
        askRole={!invite}
      />
      <form action={signOut} className="mt-6 border-t border-line pt-4">
        <Button type="submit" variant="ghost" size="sm">
          Sign out
        </Button>
      </form>
    </AuthFrame>
  );
}
