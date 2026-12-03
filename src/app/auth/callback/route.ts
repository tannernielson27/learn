import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { endEarlierAccess, markEmailConfirmed } from "@/lib/auth/emailConfirmation";
import { completeGoogleCallback } from "@/lib/auth/googleCallback";
import { GOOGLE_INTENT_COOKIE, openGoogleIntent } from "@/lib/auth/googleSignIn";
import { confirmedDeps, earlierAccessDeps, signedInUserId } from "@/lib/supabase/emailConfirmed";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signedInTarget } from "@/lib/supabase/signedInHome";

/**
 * Where Google sends someone back (#710), through Supabase, with a PKCE code: Continue with Google
 * and Connect Google both land here. The intent rides in a signed, short-lived cookie
 * (`sealGoogleIntent`), is read once and is deleted whatever happens. The rest is
 * `completeGoogleCallback`.
 */
export async function GET(request: Request): Promise<never> {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const store = await cookies();
  const intent = openGoogleIntent(
    store.get(GOOGLE_INTENT_COOKIE)?.value,
    process.env.SUPABASE_SECRET_KEY ?? "",
  );
  store.delete({ name: GOOGLE_INTENT_COOKIE, path: "/auth" });

  const supabase = await createSupabaseServerClient();
  const demo = readDemoAccount();
  const target = await completeGoogleCallback(params, intent, {
    signedInBefore: () => signedInUserId(supabase),
    exchange: (code) => supabase.auth.exchangeCodeForSession(code),
    claims: async () => (await supabase.auth.getClaims()).data?.claims,
    isDemo: (email) => demo !== null && email.trim().toLowerCase() === demo.email,
    signOut: () => supabase.auth.signOut({ scope: "local" }),
    markConfirmed: () => markEmailConfirmed(confirmedDeps(supabase)),
    endEarlierAccess: (confirmed, before) =>
      endEarlierAccess(confirmed, before, earlierAccessDeps(supabase)),
    home: (next) => signedInTarget(supabase, next),
  });
  // Outside any try, because redirect() works by throwing.
  redirect(target);
}
